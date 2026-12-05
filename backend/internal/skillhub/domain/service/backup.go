package service

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"path/filepath"
	"strings"
	"time"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/google/uuid"
)

const backupLimit = 256 << 20
const backupManifestName = "skillhub-backup.json"

type backupManifest struct {
	Format int `json:"format"`
	repo.LibraryData
	WorkspaceLinks []repo.WorkspaceLink `json:",omitempty"`
}

type backupArchive struct {
	backupManifest
	files map[string]*zip.File
}

func (b backupArchive) snapshot(version model.SkillVersionSnapshot) *zip.File {
	return b.files[backupSnapshotName(version.ID)]
}

func (b backupArchive) hasSnapshot(version model.SkillVersionSnapshot) bool {
	return b.snapshot(version) != nil
}

type InvalidBackupSnapshot struct {
	VersionID model.SkillVersionID
}

func (e *InvalidBackupSnapshot) Error() string {
	return fmt.Sprintf("版本 %s 的快照无效，请先修复", e.VersionID)
}

func (e *InvalidBackupSnapshot) Unwrap() error {
	return ErrInvalid
}

func backupSnapshotName(id model.SkillVersionID) string {
	return "snapshots/" + string(id) + ".zip"
}

func (s *Library) ExportBackup(ctx context.Context, includeLinks bool) ([]byte, error) {
	s.writes.Lock()
	defer s.writes.Unlock()

	manifest := backupManifest{Format: 1}
	if err := s.store.Transaction(ctx, func(tx repo.LibraryTx) error {
		var err error
		manifest.LibraryData, err = tx.BackupData()
		if err == nil && includeLinks {
			manifest.WorkspaceLinks, err = tx.WorkspaceLinks()
		}
		return err
	}); err != nil {
		return nil, err
	}

	var output bytes.Buffer
	archive := zip.NewWriter(&output)
	metadata, err := json.Marshal(manifest)
	if err != nil {
		return nil, err
	}

	tooLarge := invalid(errors.New("技能库备份超过 256 MiB"))
	var remaining int64 = backupLimit
	exportedAt := time.Now()
	writeEntry := func(name string, input io.Reader, size int64) error {
		if size > remaining {
			return tooLarge
		}

		remaining -= size
		entry, err := archive.CreateHeader(&zip.FileHeader{
			Name:     name,
			Method:   zip.Store,
			Modified: exportedAt,
		})
		if err != nil {
			return err
		}

		_, err = io.CopyN(entry, input, size)
		return err
	}
	if err := writeEntry(backupManifestName, bytes.NewReader(metadata), int64(len(metadata))); err != nil {
		return nil, err
	}

	for _, version := range manifest.Versions {
		if err := ctx.Err(); err != nil {
			return nil, err
		}

		data, err := s.ReadArchive(version)
		if errors.Is(err, repo.ErrNotFound) {
			continue
		}
		if err != nil {
			return nil, err
		}

		if err := validateBackupSnapshot(data, version.ContentDigest); err != nil {
			return nil, &InvalidBackupSnapshot{VersionID: version.ID}
		}

		if err := writeEntry(backupSnapshotName(version.ID), bytes.NewReader(data), int64(len(data))); err != nil {
			return nil, err
		}
	}
	if err := archive.Close(); err != nil {
		return nil, err
	}

	if output.Len() > backupLimit {
		return nil, tooLarge
	}
	return output.Bytes(), nil
}

func backupFiles(input io.ReaderAt, size int64) (map[string]*zip.File, error) {
	if size < 0 || size > backupLimit {
		return nil, errors.New("技能库备份超过 256 MiB")
	}

	archive, err := zip.NewReader(input, size)
	if err != nil {
		return nil, err
	}

	files := make(map[string]*zip.File, len(archive.File))
	remaining := uint64(size) // #nosec G115 -- size is non-negative and bounded above.
	for _, file := range archive.File {
		if files[file.Name] != nil || file.Method != zip.Store || file.UncompressedSize64 != file.CompressedSize64 ||
			!file.Mode().IsRegular() || file.UncompressedSize64 > remaining {
			return nil, errors.New("技能库备份包含无效或重复的文件")
		}

		remaining -= file.UncompressedSize64
		files[file.Name] = file
	}
	if files[backupManifestName] == nil {
		return nil, errors.New("请选择从 skillhub 导出的技能库备份")
	}
	return files, nil
}

func readBackupFile(file *zip.File) ([]byte, error) {
	input, err := file.Open()
	if err != nil {
		return nil, err
	}
	defer func() {
		_ = input.Close()
	}()
	return io.ReadAll(input)
}

func parseBackup(data []byte) (backupArchive, error) {
	return parseBackupArchive(bytes.NewReader(data), int64(len(data)))
}

func parseBackupArchive(input io.ReaderAt, size int64) (backupArchive, error) {
	files, err := backupFiles(input, size)
	if err != nil {
		return backupArchive{}, invalid(err)
	}

	metadata, err := readBackupFile(files[backupManifestName])
	if err != nil {
		return backupArchive{}, invalid(err)
	}

	var manifest backupManifest
	if err := json.Unmarshal(metadata, &manifest); err != nil || manifest.Format != 1 {
		return backupArchive{}, invalid(errors.New("无法读取技能库备份，或备份格式版本不受支持"))
	}

	if err := manifest.validate(files); err != nil {
		return backupArchive{}, invalid(err)
	}
	return backupArchive{
		backupManifest: manifest,
		files:          files,
	}, nil
}

func (m backupManifest) validate(files map[string]*zip.File) error {
	skills := make(map[string]bool, len(m.Skills))
	sources := make(map[string]bool)
	for _, skill := range m.Skills {
		id := string(skill.ID)
		if !canonicalBackupID(id) || skills[id] || (skill.SourceKey != "" && sources[skill.SourceKey]) {
			return errors.New("技能库备份包含无效或重复的 Skill")
		}

		if err := validateContributions(skill.ContributionProjects); err != nil {
			return err
		}

		skills[id] = true
		sources[skill.SourceKey] = true
	}
	for _, alias := range m.Aliases {
		if alias.SourceKey == "" || sources[alias.SourceKey] || !skills[alias.SkillID] {
			return errors.New("技能库备份包含无效或重复的合并来源")
		}

		sources[alias.SourceKey] = true
	}

	policies := make(map[string]bool)
	for _, policy := range m.GitHubUpdatePolicies {
		if !skills[policy.SkillID] || policies[policy.SkillID] ||
			(policy.Policy != "follow" && policy.Policy != "off" &&
				policy.Policy != "notify" && policy.Policy != "save") ||
			len(policy.SourceRef) > 200 || strings.HasPrefix(policy.SourceRef, "-") ||
			strings.ContainsAny(policy.SourceRef, ": \t\r\n") {
			return errors.New("技能库备份包含无效或重复的更新设置")
		}

		policies[policy.SkillID] = true
	}

	links := make(map[string]bool)
	for _, link := range m.WorkspaceLinks {
		if !canonicalBackupID(link.ID) || !skills[link.SkillID] || !filepath.IsAbs(link.Directory) ||
			filepath.Clean(link.Directory) != link.Directory || links[link.Directory] {
			return errors.New("备份包含无效或重复的工作区关联")
		}

		links[link.Directory] = true
	}

	tags := make(map[string]bool, len(m.Tags))
	for _, tag := range m.Tags {
		id := string(tag.ID)
		if !canonicalBackupID(id) || tags[id] || !skills[tag.SkillId] {
			return errors.New("技能库备份包含无效或重复的标签")
		}

		tags[id] = true
	}
	versions := make(map[string]string, len(m.Versions))
	matched := 1
	for _, version := range m.Versions {
		id := string(version.ID)
		if !canonicalBackupID(id) || versions[id] != "" || !skills[version.SkillId] {
			return errors.New("技能库备份包含无效或重复的版本")
		}

		versions[id] = version.SkillId
		if files[backupSnapshotName(version.ID)] != nil {
			matched++
		}
	}
	for _, skill := range m.Skills {
		if skill.DefaultVersionId != "" && versions[skill.DefaultVersionId] != string(skill.ID) {
			return errors.New("技能库备份包含无效的默认版本")
		}
	}
	if matched != len(files) {
		return errors.New("技能库备份包含未关联的快照")
	}
	return nil
}

func canonicalBackupID(id string) bool {
	parsed, err := uuid.Parse(id)
	return err == nil && parsed.String() == id
}

func readBackupSnapshot(file *zip.File, version model.SkillVersionSnapshot) ([]byte, error) {
	data, err := readBackupFile(file)
	if err == nil {
		err = validateBackupSnapshot(data, version.ContentDigest)
	}
	if err != nil {
		return nil, invalid(fmt.Errorf("版本 %s 的快照无效: %w", version.ID, err))
	}
	return data, nil
}

func validateBackupSnapshot(data []byte, expectedDigest string) error {
	return validateSnapshotArchive(bytes.NewReader(data), int64(len(data)), expectedDigest)
}

func validateSnapshotArchive(reader io.ReaderAt, size int64, expectedDigest string) error {
	archive, err := zip.NewReader(reader, size)
	if err != nil {
		return err
	}

	if len(archive.File) > 10000 {
		return errors.New("快照文件数量超过限制")
	}

	var remaining uint64 = ArchiveLimit
	seen := make(map[string]bool, len(archive.File))
	digest := sha256.New()
	for _, file := range archive.File {
		if !fs.ValidPath(file.Name) || file.Name == "." || strings.ContainsAny(file.Name, "\\:") ||
			!file.Mode().IsRegular() || seen[file.Name] || (file.Method != zip.Store && file.Method != zip.Deflate) {
			return errors.New("快照包含无效路径或文件")
		}

		seen[file.Name] = true
		if file.UncompressedSize64 > remaining {
			return errors.New("快照解压大小超过限制")
		}

		remaining -= file.UncompressedSize64

		input, err := file.Open()
		if err != nil {
			return err
		}

		_, _ = fmt.Fprintf(digest, "%q:%d:%d\n", file.Name, file.UncompressedSize64, file.Mode().Perm())
		n, err := io.Copy(digest, io.LimitReader(input, int64(file.UncompressedSize64)+1)) // #nosec G115 -- size is bounded by ArchiveLimit.
		if err = errors.Join(err, input.Close()); err != nil {
			return err
		}

		if n != int64(file.UncompressedSize64) { // #nosec G115 -- size is bounded by ArchiveLimit.
			return errors.New("快照文件大小不符")
		}
	}

	if expectedDigest != "" && fmt.Sprintf("%x", digest.Sum(nil)) != expectedDigest {
		return errors.New("快照内容与版本摘要不符")
	}
	return nil
}

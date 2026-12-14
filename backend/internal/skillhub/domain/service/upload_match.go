package service

import (
	"archive/zip"
	"bytes"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
)

// Browser directory uploads do not preserve executable bits. Compare file
// contents against intact snapshots without changing their stored digests.
func (s *Library) matchDirectoryUpload(tx repo.LibraryTx, skill string, data []byte) (model.SkillVersionSnapshot, error) {
	versions, err := tx.SkillVersions(skill)
	if err != nil {
		return model.SkillVersionSnapshot{}, err
	}

	for _, version := range versions {
		if !s.usableSnapshot(version) {
			continue
		}
		snapshot, err := s.ReadArchive(version)
		if err != nil {
			return model.SkillVersionSnapshot{}, err
		}
		equal, err := sameArchiveContents(data, snapshot)
		if err != nil {
			return model.SkillVersionSnapshot{}, err
		}
		if equal {
			return version, nil
		}
	}
	return model.SkillVersionSnapshot{}, nil
}

func sameArchiveContents(left, right []byte) (bool, error) {
	a, err := zip.NewReader(bytes.NewReader(left), int64(len(left)))
	if err != nil {
		return false, err
	}
	b, err := zip.NewReader(bytes.NewReader(right), int64(len(right)))
	if err != nil {
		return false, err
	}
	if len(a.File) != len(b.File) {
		return false, nil
	}

	files := make(map[string]*zip.File, len(b.File))
	for _, file := range b.File {
		files[file.Name] = file
	}
	for _, file := range a.File {
		other := files[file.Name]
		if other == nil || file.UncompressedSize64 != other.UncompressedSize64 {
			return false, nil
		}
		first, _, _, err := readForComparison(file)
		if err != nil {
			return false, err
		}
		second, _, _, err := readForComparison(other)
		if err != nil {
			return false, err
		}
		if first != second {
			return false, nil
		}
	}
	return true, nil
}

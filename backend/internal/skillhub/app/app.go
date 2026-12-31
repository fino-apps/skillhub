package app

import (
	"context"
	"errors"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/app/mapper"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/infra/mcpclient"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/mcpserver"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/safecount"
	"github.com/fino-apps/skillhub/backend/pkg/errcode"
	"github.com/fino-apps/skillhub/backend/pkg/netproxy"
	pb "github.com/fino-apps/skillhub/go/skillhub/v1"
	"github.com/fino-io/core/go/fino/core"
	"github.com/fino-io/finokit/errorx"
	"github.com/fino-io/finokit/logs"
	"google.golang.org/genproto/googleapis/api/httpbody"
)

type ServiceDeps struct {
	Library               *service.Library
	Proxy                 *netproxy.Manager
	Recommendations       *service.RecommendationService
	RecommendationRunner  *service.RecommendationRunner
	Mcp                   *service.McpManager
	McpRuntime            *mcpserver.Runtime
	McpConfig             McpConfigChecker
	Usage                 *service.UsageService
	GlobalInstructions    *service.GlobalInstructionsService
	AppUpdate             *service.AppUpdateService
	Workspaces            *service.WorkspaceService
	DefaultLibraryArchive []byte
}

type skillhubServer struct {
	pb.UnimplementedSkillhubServiceServer

	library               *service.Library
	recommendations       *service.RecommendationService
	recommendationRunner  *service.RecommendationRunner
	mcp                   *service.McpManager
	mcpRuntime            *mcpserver.Runtime
	mcpConfig             McpConfigChecker
	usage                 *service.UsageService
	globalInstructions    *service.GlobalInstructionsService
	appUpdate             *service.AppUpdateService
	workspaces            *service.WorkspaceService
	defaultLibraryArchive []byte
}

func NewService(deps ServiceDeps) pb.SkillhubServiceServer {
	if deps.Proxy != nil {
		discoveryClient.Transport = deps.Proxy
	}
	return skillhubServer{
		library:               deps.Library,
		recommendations:       deps.Recommendations,
		recommendationRunner:  deps.RecommendationRunner,
		mcp:                   deps.Mcp,
		mcpRuntime:            deps.McpRuntime,
		mcpConfig:             deps.McpConfig,
		usage:                 deps.Usage,
		globalInstructions:    deps.GlobalInstructions,
		appUpdate:             deps.AppUpdate,
		workspaces:            deps.Workspaces,
		defaultLibraryArchive: deps.DefaultLibraryArchive,
	}
}

func (s skillhubServer) skillView(details service.SkillDetails) *pb.SkillView {
	available := false
	if details.Default != nil {
		available = s.library.Available(*details.Default)
	}

	return mapper.ToSkillDetailsView(details, available)
}

func (s skillhubServer) versionView(row model.SkillVersionSnapshot) *pb.VersionView {
	return mapper.ToVersionView(row, s.library.Available(row))
}

// ListSkills implements Interface. fino:req-fields 1=Keyword,8=SourceKeys,9=Categories,4=Tags,11=HasUpdate,90=PageSize,91=PageToken
func (s skillhubServer) ListSkills(ctx context.Context, in *pb.ListSkillsRequest) (*pb.ListSkillsResponse, error) {
	logs.Ctx(ctx).Debugw("ListSkills")
	if in == nil {
		logs.Ctx(ctx).Warnw("ListSkills rejected", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	filter := mapper.ToSkillFilter(in)

	rows, total, next, err := s.library.SkillsWithCount(ctx, filter, int(in.GetPageSize()), in.GetPageToken())
	if err != nil {
		return nil, rpcError(ctx, "ListSkills", err)
	}

	var skills []*pb.SkillView
	for _, row := range rows {
		skills = append(skills, s.skillView(row))
	}

	logs.Ctx(ctx).Debugw("ListSkills succeeded", "returned_count", len(skills))

	return &pb.ListSkillsResponse{
		Skills:        skills,
		TotalCount:    safecount.Int32(total),
		NextPageToken: next,
	}, nil
}

// GetSkill implements Interface. fino:req-fields 1=SkillId
func (s skillhubServer) GetSkill(ctx context.Context, in *pb.GetSkillRequest) (*pb.GetSkillResponse, error) {
	logs.Ctx(ctx).Debugw("GetSkill")
	if in == nil {
		logs.Ctx(ctx).Warnw("GetSkill rejected", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	details, err := s.library.Detail(ctx, in.GetSkillId())
	if err != nil {
		return nil, rpcError(ctx, "GetSkill", err)
	}

	logs.Ctx(ctx).Debugw("GetSkill succeeded")

	return &pb.GetSkillResponse{
		Skill: s.skillView(details),
	}, nil
}

// UpdateSkill implements Interface. fino:req-fields 1=SkillId,2=Skill
func (s skillhubServer) UpdateSkill(ctx context.Context, in *pb.UpdateSkillRequest) (*pb.UpdateSkillResponse, error) {
	logs.Ctx(ctx).Debugw("UpdateSkill")
	if in == nil {
		logs.Ctx(ctx).Warnw("UpdateSkill rejected", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	input := in.GetSkill()
	if input == nil {
		return nil, rpcError(ctx, "UpdateSkill", service.ErrInvalid)
	}

	metadata := service.Metadata{
		Category:     input.GetCategory(),
		Purpose:      input.GetPurpose(),
		Notes:        input.GetNotes(),
		UpstreamName: input.GetUpstreamName(),
		UpstreamURL:  input.GetUpstreamUrl(),
		Tags:         input.GetTags(),
	}

	details, err := s.library.ReplaceMetadata(ctx, in.GetSkillId(), metadata)
	if err != nil {
		return nil, rpcError(ctx, "UpdateSkill", err)
	}

	logs.Ctx(ctx).Infow("UpdateSkill succeeded", "skill_id", in.GetSkillId())

	return &pb.UpdateSkillResponse{
		Skill: s.skillView(details),
	}, nil
}

// DeleteSkill implements Interface. fino:req-fields 1=SkillId
func (s skillhubServer) DeleteSkill(ctx context.Context, in *pb.DeleteSkillRequest) (*core.Null, error) {
	logs.Ctx(ctx).Debugw("DeleteSkill")
	if in == nil {
		logs.Ctx(ctx).Warnw("DeleteSkill rejected", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if err := s.library.DeleteSkill(ctx, in.GetSkillId()); err != nil {
		return nil, rpcError(ctx, "DeleteSkill", err)
	}

	logs.Ctx(ctx).Infow("DeleteSkill succeeded", "skill_id", in.GetSkillId())

	return &core.Null{}, nil
}

// ListVersions implements Interface. fino:req-fields 1=SkillId,90=PageSize,91=PageToken
func (s skillhubServer) ListVersions(ctx context.Context, in *pb.ListVersionsRequest) (*pb.ListVersionsResponse, error) {
	logs.Ctx(ctx).Debugw("ListVersions")
	if in == nil {
		logs.Ctx(ctx).Warnw("ListVersions rejected", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	versions, token, err := s.library.Versions(ctx, in.GetSkillId(), int(in.GetPageSize()), in.GetPageToken())
	if err != nil {
		return nil, rpcError(ctx, "ListVersions", err)
	}

	var views []*pb.VersionView
	for _, version := range versions {
		views = append(views, s.versionView(version))
	}

	logs.Ctx(ctx).Debugw("ListVersions succeeded", "returned_count", len(views))

	return &pb.ListVersionsResponse{
		Versions:      views,
		NextPageToken: token,
	}, nil
}

// CreateVersion implements Interface. fino:req-fields 1=SkillId,2=Version
func (s skillhubServer) CreateVersion(ctx context.Context, in *pb.CreateVersionRequest) (*pb.CreateVersionResponse, error) {
	logs.Ctx(ctx).Debugw("CreateVersion")
	if in == nil {
		logs.Ctx(ctx).Warnw("CreateVersion rejected", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	input := in.GetVersion()
	if input == nil {
		return nil, rpcError(ctx, "CreateVersion", service.ErrInvalid)
	}

	versionInput := service.VersionInput{
		Notes:          input.GetNotes(),
		ExpectedDigest: input.GetExpectedDigest(),
		MakeDefault:    input.GetMakeDefault(),
	}

	version, err := s.library.CreateVersion(ctx, in.GetSkillId(), input.GetLocalPath(), input.GetSourceRef(), input.GetCommitSha(), versionInput)
	if err != nil {
		return nil, rpcError(ctx, "CreateVersion", err)
	}

	logs.Ctx(ctx).Infow("CreateVersion succeeded", "skill_id", in.GetSkillId(), "version_id", version.ID)

	return &pb.CreateVersionResponse{
		Version: s.versionView(version),
	}, nil
}

// ScanProject implements Interface. fino:req-fields 1=ProjectPath,2=DetectSkillDirectory,3=ResolveDirectories
func (s skillhubServer) ScanProject(ctx context.Context, in *pb.ScanProjectRequest) (*pb.ScanProjectResponse, error) {
	logs.Ctx(ctx).Debugw("ScanProject")
	if in == nil {
		logs.Ctx(ctx).Warnw("ScanProject rejected", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}
	if len(in.GetResolveDirectories()) > 0 {
		resolved := make([]string, 0, len(in.GetResolveDirectories()))
		for _, path := range in.GetResolveDirectories() {
			dir, err := service.ResolveWorkspaceDirectory(path)
			if err != nil {
				return nil, rpcError(ctx, "ScanProject", errcode.WrapPlatformBadRequest(err))
			}
			resolved = append(resolved, dir)
		}
		return &pb.ScanProjectResponse{ResolvedDirectories: resolved}, nil
	}

	dir, err := service.LocalDirectory(in.GetProjectPath())
	if errors.Is(err, os.ErrNotExist) {
		if in.GetDetectSkillDirectory() {
			return &pb.ScanProjectResponse{DetectedDirectory: in.GetProjectPath()}, nil
		}
		items := service.EnrichWorkspaceCandidates(in.GetProjectPath(), nil)
		return &pb.ScanProjectResponse{
			Skills: mapper.ToCandidateViews(items),
		}, nil
	}
	if err != nil {
		return nil, rpcError(ctx, "ScanProject", err)
	}

	if in.GetDetectSkillDirectory() {
		detected, err := service.DetectSkillDirectory(in.GetProjectPath())
		if err != nil {
			return nil, rpcError(ctx, "ScanProject", errcode.WrapPlatformBadRequest(err))
		}
		return &pb.ScanProjectResponse{DetectedDirectory: detected}, nil
	}

	items, err := service.ScanWorkspace(dir)
	if err != nil {
		return nil, rpcError(ctx, "ScanProject", errcode.WrapPlatformBadRequest(err))
	}
	items = service.EnrichWorkspaceCandidates(dir, items)

	logs.Ctx(ctx).Debugw("ScanProject succeeded")

	return &pb.ScanProjectResponse{
		Skills: mapper.ToCandidateViews(items),
	}, nil
}

// PreviewImport implements Interface. fino:req-fields 1=Source,2=ScanCollection,3=ScanNested
func (s skillhubServer) PreviewImport(ctx context.Context, in *pb.PreviewImportRequest) (*pb.PreviewImportResponse, error) {
	logs.Ctx(ctx).Debugw("PreviewImport")
	if in == nil {
		logs.Ctx(ctx).Warnw("PreviewImport rejected", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	source := in.GetSource()
	input := service.Source{
		Repository: source.GetRepositoryUrl(),
		Path:       source.GetSkillPath(),
		Ref:        source.GetRef(),
	}

	result, err := s.library.PreviewGitHub(ctx, input, in.GetScanCollection(), in.GetScanNested())
	if err != nil {
		return nil, rpcError(ctx, "PreviewImport", err)
	}

	logs.Ctx(ctx).Debugw("PreviewImport succeeded")

	return &pb.PreviewImportResponse{
		ResolvedCommitSha: result.Commit,
		Skills:            mapper.ToCandidateViews(result.Items),
	}, nil
}

// ImportSkill implements Interface. fino:req-fields 1=RepositoryUrl,2=SourceRef,3=CommitSha,4=SkillPaths,11=Metadata
func (s skillhubServer) ImportSkill(ctx context.Context, in *pb.ImportSkillRequest) (*pb.ImportSkillResponse, error) {
	logs.Ctx(ctx).Debugw("ImportSkill")
	if in == nil {
		logs.Ctx(ctx).Warnw("ImportSkill rejected", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	metadata := mapper.ToImportMetadata(in.GetMetadata())
	result, err := s.library.ImportDirectories(ctx, in.GetRepositoryUrl(), in.GetSourceRef(), in.GetCommitSha(), in.GetSkillPaths(), metadata)
	if err != nil {
		return nil, rpcError(ctx, "ImportSkill", err)
	}

	if len(result.Failures) > 0 {
		logs.Ctx(ctx).Warnw("ImportSkill completed with failures", "reason", "partial_failure", "failed_count", len(result.Failures))
	}
	cache := s.library.GitCacheStats()
	logs.Ctx(ctx).Infow("ImportSkill completed",
		"added_count", result.Added,
		"existing_count", result.Existing,
		"git_cache_hits_total", cache.Hits,
		"git_cache_misses_total", cache.Misses,
		"git_cache_evictions_total", cache.Evictions,
		"git_import_fetches_total", cache.Fetches,
	)

	return mapper.ToImportSkillResponse(result, failureMessage), nil
}

// SetDefaultVersion implements Interface. fino:req-fields 1=SkillId,2=VersionId
func (s skillhubServer) SetDefaultVersion(ctx context.Context, in *pb.SetDefaultVersionRequest) (*core.Null, error) {
	logs.Ctx(ctx).Debugw("SetDefaultVersion")
	if in == nil {
		logs.Ctx(ctx).Warnw("SetDefaultVersion rejected", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if err := s.library.SetDefault(ctx, in.GetSkillId(), in.GetVersionId()); err != nil {
		return nil, rpcError(ctx, "SetDefaultVersion", err)
	}

	logs.Ctx(ctx).Infow("SetDefaultVersion succeeded", "skill_id", in.GetSkillId(), "version_id", in.GetVersionId())

	return &core.Null{}, nil
}

// DeleteVersion implements Interface. fino:req-fields 1=SkillId,2=VersionId
func (s skillhubServer) DeleteVersion(ctx context.Context, in *pb.DeleteVersionRequest) (*core.Null, error) {
	logs.Ctx(ctx).Debugw("DeleteVersion")
	if in == nil {
		logs.Ctx(ctx).Warnw("DeleteVersion rejected", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if err := s.library.DeleteVersion(ctx, in.GetSkillId(), in.GetVersionId()); err != nil {
		return nil, rpcError(ctx, "DeleteVersion", err)
	}

	logs.Ctx(ctx).Infow("DeleteVersion succeeded", "skill_id", in.GetSkillId(), "version_id", in.GetVersionId())

	return &core.Null{}, nil
}

// GetVersionContent implements Interface. fino:req-fields 1=SkillId,2=VersionId
func (s skillhubServer) GetVersionContent(ctx context.Context, in *pb.GetVersionContentRequest) (*pb.GetVersionContentResponse, error) {
	logs.Ctx(ctx).Debugw("GetVersionContent")
	if in == nil {
		logs.Ctx(ctx).Warnw("GetVersionContent rejected", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	result, err := s.library.VersionContents(ctx, in.GetSkillId(), in.GetVersionId())
	if err != nil {
		return nil, rpcError(ctx, "GetVersionContent", err)
	}

	logs.Ctx(ctx).Debugw("GetVersionContent succeeded")

	return &pb.GetVersionContentResponse{
		Description: result.Description,
		Files:       result.Files,
	}, nil
}

// GetVersionFile implements Interface. fino:req-fields 1=SkillId,2=VersionId,3=Path
func (s skillhubServer) GetVersionFile(ctx context.Context, in *pb.GetVersionFileRequest) (*pb.GetVersionFileResponse, error) {
	logs.Ctx(ctx).Debugw("GetVersionFile")
	if in == nil {
		logs.Ctx(ctx).Warnw("GetVersionFile rejected", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	result, err := s.library.VersionFile(ctx, in.GetSkillId(), in.GetVersionId(), in.GetPath())
	if err != nil {
		return nil, rpcError(ctx, "GetVersionFile", err)
	}

	logs.Ctx(ctx).Debugw("GetVersionFile succeeded")

	return &pb.GetVersionFileResponse{
		Text:      result.Text,
		Size:      result.Size,
		Binary:    result.Binary,
		TooLarge:  result.TooLarge,
		ImageData: result.ImageData,
		ImageType: result.ImageType,
	}, nil
}

// DownloadZip implements Interface. fino:req-fields 1=SkillId,2=VersionId,3=IncludeRootDirectory
func (s skillhubServer) DownloadZip(ctx context.Context, in *pb.DownloadZipRequest) (*pb.DownloadZipResponse, error) {
	logs.Ctx(ctx).Debugw("DownloadZip")
	if in == nil {
		logs.Ctx(ctx).Warnw("DownloadZip rejected", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	name, data, err := s.library.DownloadArchive(ctx, in.GetSkillId(), in.GetVersionId(), in.GetIncludeRootDirectory())
	if err != nil {
		return nil, rpcError(ctx, "DownloadZip", err)
	}

	logs.Ctx(ctx).Debugw("DownloadZip succeeded")

	return &pb.DownloadZipResponse{
		Archive: &httpbody.HttpBody{
			Data:        data,
			ContentType: "application/zip",
		},
		Filename: name + ".zip",
	}, nil
}

// SelectLocalDirectory implements Interface. fino:req-fields
func (s skillhubServer) SelectLocalDirectory(ctx context.Context, in *pb.SelectLocalDirectoryRequest) (*pb.SelectLocalDirectoryResponse, error) {
	logs.Ctx(ctx).Debugw("SelectLocalDirectory")
	if in == nil {
		logs.Ctx(ctx).Warnw("SelectLocalDirectory rejected", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	path, err := s.library.PickDirectory(ctx)
	if err != nil {
		return nil, rpcError(ctx, "SelectLocalDirectory", errcode.WrapPlatformBadRequest(err))
	}

	logs.Ctx(ctx).Debugw("SelectLocalDirectory succeeded")

	return &pb.SelectLocalDirectoryResponse{
		Path: path,
	}, nil
}

// ExportVersionToDirectory implements Interface. fino:req-fields 1=SkillId,2=VersionId,3=Directory,4=ChooseDirectory
func (s skillhubServer) ExportVersionToDirectory(ctx context.Context, in *pb.ExportVersionToDirectoryRequest) (*pb.ExportVersionToDirectoryResponse, error) {
	logs.Ctx(ctx).Debugw("ExportVersionToDirectory")
	if in == nil {
		logs.Ctx(ctx).Warnw("ExportVersionToDirectory rejected", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	path, err := s.library.Export(ctx, in.GetSkillId(), in.GetVersionId(), in.GetDirectory(), in.GetChooseDirectory())
	if err != nil {
		return nil, rpcError(ctx, "ExportVersionToDirectory", err)
	}

	logs.Ctx(ctx).Infow("ExportVersionToDirectory succeeded", "skill_id", in.GetSkillId(), "version_id", in.GetVersionId())

	return &pb.ExportVersionToDirectoryResponse{
		Path: path,
	}, nil
}

// RepairVersion implements Interface. fino:req-fields 1=SkillId,2=VersionId
func (s skillhubServer) RepairVersion(ctx context.Context, in *pb.RepairVersionRequest) (*core.Null, error) {
	logs.Ctx(ctx).Debugw("RepairVersion")
	if in == nil {
		logs.Ctx(ctx).Warnw("RepairVersion rejected", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if err := s.library.Repair(ctx, in.GetSkillId(), in.GetVersionId()); err != nil {
		return nil, rpcError(ctx, "RepairVersion", err)
	}

	logs.Ctx(ctx).Infow("RepairVersion succeeded", "skill_id", in.GetSkillId(), "version_id", in.GetVersionId())

	return &core.Null{}, nil
}

// ListFacets implements Interface. fino:req-fields
func (s skillhubServer) ListFacets(ctx context.Context, in *pb.ListFacetsRequest) (*pb.ListFacetsResponse, error) {
	logs.Ctx(ctx).Debugw("ListFacets")
	if in == nil {
		logs.Ctx(ctx).Warnw("ListFacets rejected", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	result, err := s.library.Facets(ctx)
	if err != nil {
		return nil, rpcError(ctx, "ListFacets", err)
	}

	logs.Ctx(ctx).Debugw("ListFacets succeeded")

	options := make([]*pb.SourceOption, 0, len(result.SourceOptions))
	for _, option := range result.SourceOptions {
		options = append(options, &pb.SourceOption{
			Key:   option.Key,
			Label: option.Label,
		})
	}
	return &pb.ListFacetsResponse{
		Categories:    result.Categories,
		SourceOptions: options,
		Tags:          result.Tags,
	}, nil
}

// BatchUpdateSkillMetadata implements Interface. fino:req-fields 1=Changes
func (s skillhubServer) BatchUpdateSkillMetadata(ctx context.Context, in *pb.BatchUpdateSkillMetadataRequest) (*core.Null, error) {
	logs.Ctx(ctx).Debugw("BatchUpdateSkillMetadata")
	if in == nil {
		logs.Ctx(ctx).Warnw("BatchUpdateSkillMetadata rejected", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	input := make([]service.MetadataChange, 0, len(in.GetChanges()))
	for _, change := range in.GetChanges() {
		if change == nil {
			return nil, rpcError(ctx, "BatchUpdateSkillMetadata", service.ErrInvalid)
		}

		input = append(input, service.MetadataChange{
			SkillID:    change.GetSkillId(),
			Revision:   change.GetRevision(),
			Category:   change.Category,
			Purpose:    change.Purpose,
			AddTags:    change.GetAddTags(),
			RemoveTags: change.GetRemoveTags(),
		})
	}

	if err := s.library.Organize(ctx, input); err != nil {
		return nil, rpcError(ctx, "BatchUpdateSkillMetadata", err)
	}

	logs.Ctx(ctx).Infow("BatchUpdateSkillMetadata succeeded", "updated_count", len(input))

	return &core.Null{}, nil
}

// UploadZip implements Interface. fino:req-fields 1=File
func (s skillhubServer) UploadZip(ctx context.Context, in *pb.UploadZipRequest) (*pb.UploadZipResponse, error) {
	logs.Ctx(ctx).Debugw("UploadZip")
	if in == nil {
		logs.Ctx(ctx).Warnw("UploadZip rejected", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	result, err := s.library.StageArchive(in.GetFile())
	if err != nil {
		return nil, rpcError(ctx, "UploadZip", err)
	}

	logs.Ctx(ctx).Infow("UploadZip succeeded", "candidate_count", len(result.Items))

	return &pb.UploadZipResponse{
		UploadId: result.ID,
		Skills:   mapper.ToCandidateViews(result.Items),
	}, nil
}

// CommitUpload implements Interface. fino:req-fields 1=UploadId,2=SkillPaths,3=TargetSkillId,4=MakeDefault,10=DirectoryUpload,12=Metadata,13=CreateSeparate
func (s skillhubServer) CommitUpload(ctx context.Context, in *pb.CommitUploadRequest) (*pb.ImportSkillResponse, error) {
	logs.Ctx(ctx).Debugw("CommitUpload")
	if in == nil {
		logs.Ctx(ctx).Warnw("CommitUpload rejected", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	metadata := mapper.ToImportMetadata(in.GetMetadata())
	result, err := s.library.ImportArchive(ctx, in.GetUploadId(), in.GetTargetSkillId(), in.GetSkillPaths(), service.ArchiveImportOptions{
		MakeDefault:     in.GetMakeDefault(),
		DirectoryUpload: in.GetDirectoryUpload(),
		CreateSeparate:  in.GetCreateSeparate(),
		Metadata:        metadata,
	})
	if err != nil {
		return nil, rpcError(ctx, "CommitUpload", err)
	}

	if len(result.Failures) > 0 {
		logs.Ctx(ctx).Warnw("CommitUpload completed with failures", "reason", "partial_failure", "failed_count", len(result.Failures))
	}
	logs.Ctx(ctx).Infow("CommitUpload completed", "added_count", result.Added, "existing_count", result.Existing)

	return mapper.ToImportSkillResponse(result, failureMessage), nil
}

// CompareSkills implements Interface. fino:req-fields 1=Left,2=Right
func (s skillhubServer) CompareSkills(ctx context.Context, in *pb.CompareSkillsRequest) (*pb.CompareSkillsResponse, error) {
	logs.Ctx(ctx).Debugw("CompareSkills")
	if in == nil {
		logs.Ctx(ctx).Warnw("CompareSkills rejected", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	diff, err := s.library.Compare(ctx, mapper.ToServiceLocation(in.GetLeft()), mapper.ToServiceLocation(in.GetRight()))
	if err != nil {
		return nil, rpcError(ctx, "CompareSkills", err)
	}

	logs.Ctx(ctx).Debugw("CompareSkills succeeded", "changed_count", len(diff.Files))

	return mapper.ToCompareSkillsResponse(diff), nil
}

// GetInstallCommand implements Interface. fino:req-fields 1=SkillId,2=VersionId,3=Global
func (s skillhubServer) GetInstallCommand(ctx context.Context, in *pb.GetInstallCommandRequest) (*pb.GetInstallCommandResponse, error) {
	logs.Ctx(ctx).Debugw("GetInstallCommand")
	if in == nil {
		logs.Ctx(ctx).Warnw("GetInstallCommand rejected", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	command, err := s.library.InstallCommand(ctx, in.GetSkillId(), in.GetVersionId(), in.GetGlobal())
	if err != nil {
		return nil, rpcError(ctx, "GetInstallCommand", err)
	}

	logs.Ctx(ctx).Debugw("GetInstallCommand succeeded")

	return &pb.GetInstallCommandResponse{
		Command: command,
	}, nil
}

// BatchDeleteSkills implements Interface. fino:req-fields 1=SkillIds
func (s skillhubServer) BatchDeleteSkills(ctx context.Context, in *pb.BatchDeleteSkillsRequest) (*core.Null, error) {
	logs.Ctx(ctx).Debugw("BatchDeleteSkills")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid batch_delete_skills request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if err := s.library.BatchDeleteSkills(ctx, in.GetSkillIds()); err != nil {
		return nil, rpcError(ctx, "BatchDeleteSkills", err)
	}

	logs.Ctx(ctx).Infow("BatchDeleteSkills succeeded", "requested_count", len(in.GetSkillIds()))
	return &core.Null{}, nil
}

// ExportLibrary implements Interface. fino:req-fields 1=IncludeWorkspaceLinks
func (s skillhubServer) ExportLibrary(ctx context.Context, in *pb.ExportLibraryRequest) (*pb.ExportLibraryResponse, error) {
	logs.Ctx(ctx).Debugw("ExportLibrary")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid export_library request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	data, err := s.library.ExportBackup(ctx, in.GetIncludeWorkspaceLinks())
	if err != nil {
		return nil, rpcError(ctx, "ExportLibrary", err)
	}

	logs.Ctx(ctx).Infow("ExportLibrary succeeded")

	return &pb.ExportLibraryResponse{
		Archive: &httpbody.HttpBody{
			Data:        data,
			ContentType: "application/zip",
		},
		Filename: "skillhub-backup.zip",
	}, nil
}

// PreviewLibraryImport implements Interface. fino:req-fields 1=File
func (s skillhubServer) PreviewLibraryImport(ctx context.Context, in *pb.PreviewLibraryImportRequest) (*pb.PreviewLibraryImportResponse, error) {
	logs.Ctx(ctx).Debugw("PreviewLibraryImport")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid preview_library_import request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	return previewBackupResponse(ctx, s.library, "PreviewLibraryImport", in.GetFile())
}

func previewBackupResponse(ctx context.Context, library *service.Library, operation string, data []byte) (*pb.PreviewLibraryImportResponse, error) {
	result, err := library.PreviewBackupImport(ctx, data)
	if err != nil {
		return nil, rpcError(ctx, operation, err)
	}

	response := &pb.PreviewLibraryImportResponse{UploadId: result.UploadID}
	for _, target := range result.Targets {
		response.Targets = append(response.Targets, mapper.ToMergeSkillEntry(target))
	}

	for _, item := range result.Items {
		view := &pb.BackupImportItem{
			Skill:         mapper.ToMergeSkillEntry(item.Skill),
			ExactTargetId: item.ExactTargetID,
		}
		for _, candidate := range item.Candidates {
			view.Candidates = append(view.Candidates, &pb.BackupMergeCandidate{
				TargetSkillId: candidate.TargetID,
				Summary:       mapper.ToVersionMergeSummary(candidate.Summary),
			})
		}
		response.Items = append(response.Items, view)
	}

	return response, nil
}

// CommitLibraryImport implements Interface. fino:req-fields 1=UploadId,2=Choices
func (s skillhubServer) CommitLibraryImport(ctx context.Context, in *pb.CommitLibraryImportRequest) (*pb.CommitLibraryImportResponse, error) {
	logs.Ctx(ctx).Debugw("CommitLibraryImport")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid commit_library_import request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	choices := make([]service.BackupChoice, 0, len(in.GetChoices()))
	for _, choice := range in.GetChoices() {
		choices = append(choices, service.BackupChoice{
			SkillID:  choice.GetSkillId(),
			Action:   choice.GetAction(),
			TargetID: choice.GetTargetSkillId(),
		})
	}

	result, err := s.library.CommitBackupImport(ctx, in.GetUploadId(), choices)
	if err != nil {
		return nil, rpcError(ctx, "CommitLibraryImport", err)
	}

	return &pb.CommitLibraryImportResponse{
		AddedCount:   result.Added,
		MergedCount:  result.Merged,
		SkippedCount: result.Skipped,
		Versions:     mapper.ToVersionMergeSummary(result.Versions),
	}, nil
}

// PreviewSkillMerge implements Interface. fino:req-fields 1=SkillId,2=TargetSkillId,3=BackupUploadId
func (s skillhubServer) PreviewSkillMerge(ctx context.Context, in *pb.PreviewSkillMergeRequest) (*pb.VersionMergeSummary, error) {
	logs.Ctx(ctx).Debugw("PreviewSkillMerge")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid preview_skill_merge request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if in.GetBackupUploadId() != "" {
		result, err := s.library.PreviewBackupMerge(ctx, in.GetBackupUploadId(), in.GetSkillId(), in.GetTargetSkillId())
		if err != nil {
			return nil, rpcError(ctx, "PreviewSkillMerge", err)
		}
		return mapper.ToVersionMergeSummary(result), nil
	}

	result, err := s.library.MergeSkills(ctx, in.GetSkillId(), in.GetTargetSkillId(), "")
	if err != nil {
		return nil, rpcError(ctx, "PreviewSkillMerge", err)
	}

	return mapper.ToVersionMergeSummary(result), nil
}

// MergeSkill implements Interface. fino:req-fields 1=SkillId,2=TargetSkillId,3=Revision
func (s skillhubServer) MergeSkill(ctx context.Context, in *pb.SkillMergeRequest) (*pb.VersionMergeSummary, error) {
	logs.Ctx(ctx).Debugw("MergeSkill")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid merge_skill request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if in.GetRevision() == "" {
		return nil, rpcError(ctx, "MergeSkill", service.ErrInvalid)
	}

	result, err := s.library.MergeSkills(ctx, in.GetSkillId(), in.GetTargetSkillId(), in.GetRevision())
	if err != nil {
		return nil, rpcError(ctx, "MergeSkill", err)
	}

	return mapper.ToVersionMergeSummary(result), nil
}

// SearchDiscovery implements Interface. fino:req-fields 1=Query,2=Refresh
func (s skillhubServer) SearchDiscovery(ctx context.Context, in *pb.SearchDiscoveryRequest) (*pb.SearchDiscoveryResponse, error) {
	logs.Ctx(ctx).Debugw("SearchDiscovery")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid search_discovery request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	return searchDiscovery(ctx, in.GetQuery(), in.GetRefresh())
}

// ListDiscovery implements Interface. fino:req-fields 1=Board,2=Refresh
func (s skillhubServer) ListDiscovery(ctx context.Context, in *pb.ListDiscoveryRequest) (*pb.ListDiscoveryResponse, error) {
	logs.Ctx(ctx).Debugw("ListDiscovery")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid list_discovery request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	return listDiscovery(ctx, in.GetBoard(), in.GetRefresh())
}

// FindGitHubSkill implements Interface. fino:req-fields 1=RepositoryUrl,2=SkillPath
func (s skillhubServer) FindGitHubSkill(ctx context.Context, in *pb.FindGitHubSkillRequest) (*pb.FindGitHubSkillResponse, error) {
	logs.Ctx(ctx).Debugw("FindGitHubSkill")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid find_git_hub_skill request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	id, err := s.library.FindGitHubSkill(ctx, in.GetRepositoryUrl(), in.GetSkillPath())
	if err != nil {
		return nil, rpcError(ctx, "FindGitHubSkill", err)
	}
	return &pb.FindGitHubSkillResponse{SkillId: id}, nil
}

// ListUserWorkspaces implements Interface. fino:req-fields 1=SharedOnly
func (s skillhubServer) ListUserWorkspaces(ctx context.Context, in *pb.ListUserWorkspacesRequest) (*pb.ListUserWorkspacesResponse, error) {
	logs.Ctx(ctx).Debugw("ListUserWorkspaces")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid list_user_workspaces request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	items, err := service.UserWorkspaces(in.GetSharedOnly())
	if err != nil {
		return nil, rpcError(ctx, "ListUserWorkspaces", err)
	}

	workspaces := make([]*pb.UserWorkspace, 0, len(items))
	for _, item := range items {
		workspaces = append(workspaces, &pb.UserWorkspace{
			Id:      item.ID,
			Name:    item.Name,
			Path:    item.Path,
			Skills:  mapper.ToCandidateViews(item.Skills),
			Missing: item.Missing,
			Error:   item.Error,
		})
	}
	return &pb.ListUserWorkspacesResponse{Workspaces: workspaces}, nil
}

// GetWorkspaceSkill implements Interface. fino:req-fields 1=Directory,2=FilePath
func (s skillhubServer) GetWorkspaceSkill(ctx context.Context, in *pb.GetWorkspaceSkillRequest) (*pb.GetWorkspaceSkillResponse, error) {
	logs.Ctx(ctx).Debugw("GetWorkspaceSkill")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid get_workspace_skill request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	content, err := service.ReadWorkspaceContent(in.GetDirectory(), in.GetFilePath())
	if err != nil {
		return nil, rpcError(ctx, "GetWorkspaceSkill", errcode.WrapPlatformBadRequest(err))
	}

	return &pb.GetWorkspaceSkillResponse{
		Name:        content.Manifest.Name,
		Description: content.Manifest.Description,
		Files:       content.Files,
		Text:        content.Preview.Text,
		Size:        content.Preview.Size,
		Binary:      content.Preview.Binary,
		TooLarge:    content.Preview.TooLarge,
		ImageData:   content.Preview.ImageData,
		ImageType:   content.Preview.ImageType,
	}, nil
}

// PreviewWorkspaceImport implements Interface. fino:req-fields 1=Directory
func (s skillhubServer) PreviewWorkspaceImport(ctx context.Context, in *pb.PreviewWorkspaceImportRequest) (*pb.PreviewWorkspaceImportResponse, error) {
	logs.Ctx(ctx).Debugw("PreviewWorkspaceImport")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid preview_workspace_import request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	preview, err := s.library.PreviewWorkspaceImport(ctx, in.GetDirectory())
	if err != nil {
		return nil, rpcError(ctx, "PreviewWorkspaceImport", err)
	}

	candidates := make([]*pb.WorkspaceImportCandidate, 0, len(preview.Candidates))
	for _, item := range preview.Candidates {
		candidates = append(candidates, &pb.WorkspaceImportCandidate{
			SkillId:           item.SkillID,
			Name:              item.Name,
			Source:            item.Source,
			SameSource:        item.SameSource,
			SameName:          item.SameName,
			MatchingVersionId: item.MatchingVersionID,
			SnapshotAvailable: item.SnapshotAvailable,
			DefaultVersionId:  item.DefaultVersionID,
		})
	}
	return &pb.PreviewWorkspaceImportResponse{
		Name:       preview.Name,
		Digest:     preview.Digest,
		Revision:   preview.Revision,
		Candidates: candidates,
	}, nil
}

// CommitWorkspaceImport implements Interface. fino:req-fields 1=Directory,2=Digest,3=Revision,4=Action,5=TargetSkillId,6=Project
func (s skillhubServer) CommitWorkspaceImport(ctx context.Context, in *pb.CommitWorkspaceImportRequest) (*pb.CommitWorkspaceImportResponse, error) {
	logs.Ctx(ctx).Debugw("CommitWorkspaceImport")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid commit_workspace_import request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	version, created, err := s.library.CommitWorkspaceImport(
		ctx,
		in.GetDirectory(),
		in.GetDigest(),
		in.GetRevision(),
		in.GetAction(),
		in.GetTargetSkillId(),
		mapper.ToContributionProject(in.GetProject()),
	)
	if err != nil {
		return nil, rpcError(ctx, "CommitWorkspaceImport", err)
	}

	return &pb.CommitWorkspaceImportResponse{
		SkillId:   version.SkillId,
		VersionId: string(version.ID),
		Created:   created,
	}, nil
}

// GetWorkspaceLink implements Interface. fino:req-fields 1=Directory
func (s skillhubServer) GetWorkspaceLink(ctx context.Context, in *pb.GetWorkspaceLinkRequest) (*pb.GetWorkspaceLinkResponse, error) {
	logs.Ctx(ctx).Debugw("GetWorkspaceLink")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid get_workspace_link request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	result, err := s.library.WorkspaceLink(ctx, in.GetDirectory())
	if err != nil {
		return nil, rpcError(ctx, "GetWorkspaceLink", err)
	}
	return mapper.ToWorkspaceLinkResponse(result), nil
}

// SetWorkspaceLink implements Interface. fino:req-fields 1=Directory,2=SkillId,3=ExpectedDigest
func (s skillhubServer) SetWorkspaceLink(ctx context.Context, in *pb.SetWorkspaceLinkRequest) (*pb.GetWorkspaceLinkResponse, error) {
	logs.Ctx(ctx).Debugw("SetWorkspaceLink")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid set_workspace_link request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	result, err := s.library.SetWorkspaceLink(ctx, in.GetDirectory(), in.GetSkillId(), in.GetExpectedDigest())
	if err != nil {
		return nil, rpcError(ctx, "SetWorkspaceLink", err)
	}
	return mapper.ToWorkspaceLinkResponse(result), nil
}

// DeleteWorkspaceLink implements Interface. fino:req-fields 1=Directory
func (s skillhubServer) DeleteWorkspaceLink(ctx context.Context, in *pb.DeleteWorkspaceLinkRequest) (*core.Null, error) {
	logs.Ctx(ctx).Debugw("DeleteWorkspaceLink")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid delete_workspace_link request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if err := s.library.DeleteWorkspaceLink(ctx, in.GetDirectory()); err != nil {
		return nil, rpcError(ctx, "DeleteWorkspaceLink", err)
	}
	return &core.Null{}, nil
}

// SaveWorkspaceVersion implements Interface. fino:req-fields 1=Directory,2=ExpectedDigest,3=SkillId,4=MakeDefault,5=Project
func (s skillhubServer) SaveWorkspaceVersion(ctx context.Context, in *pb.SaveWorkspaceVersionRequest) (*pb.GetWorkspaceLinkResponse, error) {
	logs.Ctx(ctx).Debugw("SaveWorkspaceVersion")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid save_workspace_version request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	result, err := s.library.SaveWorkspaceVersion(
		ctx,
		in.GetDirectory(),
		in.GetSkillId(),
		in.GetExpectedDigest(),
		in.GetMakeDefault(),
		mapper.ToContributionProject(in.GetProject()),
	)
	if err != nil {
		return nil, rpcError(ctx, "SaveWorkspaceVersion", err)
	}
	return mapper.ToWorkspaceLinkResponse(result), nil
}

// ApplyWorkspaceVersion implements Interface. fino:req-fields 1=Directory,2=ExpectedDigest,3=SkillId,4=VersionId
func (s skillhubServer) ApplyWorkspaceVersion(ctx context.Context, in *pb.ApplyWorkspaceVersionRequest) (*pb.GetWorkspaceLinkResponse, error) {
	logs.Ctx(ctx).Debugw("ApplyWorkspaceVersion")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid apply_workspace_version request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	result, err := s.library.ApplyWorkspaceVersion(ctx, in.GetDirectory(), in.GetSkillId(), in.GetVersionId(), in.GetExpectedDigest())
	if err != nil {
		return nil, rpcError(ctx, "ApplyWorkspaceVersion", err)
	}

	return mapper.ToWorkspaceLinkResponse(result), nil
}

// ManageWorkspaceSkill implements Interface. fino:req-fields 1=Action,2=Directory,3=Name,4=Description,5=SkillId,6=VersionId,7=Path,8=ExpectedDigest
func (s skillhubServer) ManageWorkspaceSkill(ctx context.Context, in *pb.ManageWorkspaceSkillRequest) (*pb.ManageWorkspaceSkillResponse, error) {
	logs.Ctx(ctx).Debugw("ManageWorkspaceSkill")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid manage_workspace_skill request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	directory, err := s.library.ManageWorkspaceSkill(
		ctx,
		in.GetAction(),
		in.GetDirectory(),
		in.GetName(),
		in.GetDescription(),
		in.GetSkillId(),
		in.GetVersionId(),
		in.GetPath(),
		in.GetExpectedDigest(),
	)
	if err != nil {
		var warning *service.WorkspaceRestoredWarning
		if errors.As(err, &warning) {
			return &pb.ManageWorkspaceSkillResponse{
				Directory: directory,
				Warning:   warning.Message,
			}, nil
		}
		return nil, rpcError(ctx, "ManageWorkspaceSkill", err)
	}

	return &pb.ManageWorkspaceSkillResponse{Directory: directory}, nil
}

// ListWorkspaceTrash implements Interface. fino:req-fields 1=Directory
func (s skillhubServer) ListWorkspaceTrash(ctx context.Context, in *pb.ListWorkspaceTrashRequest) (*pb.ListWorkspaceTrashResponse, error) {
	logs.Ctx(ctx).Debugw("ListWorkspaceTrash")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid list_workspace_trash request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	items, err := s.library.ListWorkspaceTrash(in.GetDirectory())
	if err != nil {
		return nil, rpcError(ctx, "ListWorkspaceTrash", err)
	}

	response := &pb.ListWorkspaceTrashResponse{}
	for _, item := range items {
		response.Items = append(response.Items, &pb.WorkspaceTrashItem{
			Path:         item.Path,
			Name:         item.Name,
			OriginalPath: item.OriginalPath,
			DeletedAt:    item.DeletedAt,
			State:        item.State,
			SnapshotPath: item.SnapshotPath,
			Symlink:      item.Symlink,
			LinkTarget:   item.LinkTarget,
		})
	}
	return response, nil
}

// GetGitHubUpdateSettings implements Interface. fino:req-fields
func (s skillhubServer) GetGitHubUpdateSettings(ctx context.Context, in *pb.GetGitHubUpdateSettingsRequest) (*pb.GetGitHubUpdateSettingsResponse, error) {
	logs.Ctx(ctx).Debugw("GetGitHubUpdateSettings")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid get_git_hub_update_settings request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	settings, err := s.library.UpdateSettings(ctx)
	if err != nil {
		return nil, rpcError(ctx, "GetGitHubUpdateSettings", err)
	}

	return s.gitHubUpdateSettingsResponse(settings), nil
}

// SetGitHubUpdateSettings implements Interface. fino:req-fields 1=Enabled,2=IntervalHours,3=AutoSave
func (s skillhubServer) SetGitHubUpdateSettings(ctx context.Context, in *pb.SetGitHubUpdateSettingsRequest) (*pb.GetGitHubUpdateSettingsResponse, error) {
	logs.Ctx(ctx).Debugw("SetGitHubUpdateSettings")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid set_git_hub_update_settings request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	settings := model.GitHubUpdateSettingsSnapshot{
		Enabled:       in.GetEnabled(),
		IntervalHours: in.GetIntervalHours(),
		AutoSave:      in.GetAutoSave(),
	}
	if err := s.library.SetUpdateSettings(ctx, settings); err != nil {
		return nil, rpcError(ctx, "SetGitHubUpdateSettings", err)
	}

	return s.gitHubUpdateSettingsResponse(settings), nil
}

func (s skillhubServer) gitHubUpdateSettingsResponse(settings model.GitHubUpdateSettingsSnapshot) *pb.GetGitHubUpdateSettingsResponse {
	check := s.library.ManualUpdateCheckStatus()
	auto := s.library.AutoUpdateCheckStatus()
	response := &pb.GetGitHubUpdateSettingsResponse{
		Enabled:          settings.Enabled,
		IntervalHours:    settings.IntervalHours,
		AutoSave:         settings.AutoSave,
		ManualCheckState: check.State,
		AutoCheckProgress: &pb.GitHubAutoCheckProgress{
			Total:          auto.Total,
			Checked:        auto.Checked,
			Revision:       auto.Revision,
			PendingTotal:   auto.PendingTotal,
			PendingChecked: auto.PendingChecked,
		},
	}
	if check.Ready {
		response.ManualCheckProgress = &pb.GitHubManualCheckProgress{
			Total:          check.Total,
			Checked:        check.Checked,
			Available:      check.Available,
			Failed:         check.Failed,
			PendingTotal:   check.PendingTotal,
			PendingChecked: check.PendingChecked,
		}
	}
	return response
}

// GetGitHubUpdate implements Interface. fino:req-fields 1=SkillId
func (s skillhubServer) GetGitHubUpdate(ctx context.Context, in *pb.GetGitHubUpdateRequest) (*pb.GetGitHubUpdateResponse, error) {
	logs.Ctx(ctx).Debugw("GetGitHubUpdate")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid get_git_hub_update request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	return s.gitHubUpdateResponse(ctx, in.GetSkillId())
}

// SetGitHubUpdate implements Interface. fino:req-fields 1=SkillId,2=Policy,3=SourceRef
func (s skillhubServer) SetGitHubUpdate(ctx context.Context, in *pb.SetGitHubUpdateRequest) (*pb.GetGitHubUpdateResponse, error) {
	logs.Ctx(ctx).Debugw("SetGitHubUpdate")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid set_git_hub_update request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if err := s.library.SetUpdateEntry(ctx, in.GetSkillId(), in.GetPolicy(), in.GetSourceRef()); err != nil {
		return nil, rpcError(ctx, "SetGitHubUpdate", err)
	}
	return s.gitHubUpdateResponse(ctx, in.GetSkillId())
}

// CheckGitHubUpdates implements Interface. fino:req-fields 1=SkillId,2=ProgressFilter
func (s skillhubServer) CheckGitHubUpdates(ctx context.Context, in *pb.CheckGitHubUpdatesRequest) (*core.Null, error) {
	logs.Ctx(ctx).Debugw("CheckGitHubUpdates")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid check_git_hub_updates request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	var err error
	if in.GetSkillId() == "" {
		err = s.library.QueueUpdateCheck(ctx, mapper.ToSkillFilter(in.GetProgressFilter()))
	} else {
		err = s.library.StartUpdateCheck(ctx, in.GetSkillId())
	}
	if err != nil {
		return nil, rpcError(ctx, "CheckGitHubUpdates", err)
	}
	return &core.Null{}, nil
}

func (s skillhubServer) gitHubUpdateResponse(ctx context.Context, skillID string) (*pb.GetGitHubUpdateResponse, error) {
	status, err := s.library.UpdateStatus(ctx, skillID)
	if err != nil {
		return nil, rpcError(ctx, "GetGitHubUpdate", err)
	}

	entry := status.Entry
	checking, taskError := s.library.UpdateTask(skillID)
	if taskError != "" {
		entry.CheckError = taskError
	}

	return &pb.GetGitHubUpdateResponse{Update: &pb.GitHubUpdateView{
		SkillId:           skillID,
		Policy:            entry.Policy,
		SourceRef:         entry.SourceRef,
		State:             status.State,
		CommitSha:         status.Commit,
		MatchingVersionId: status.MatchingVersion,
		CheckedAt:         entry.CheckedAt,
		AttemptedAt:       entry.AttemptedAt,
		CheckError:        entry.CheckError,
		SaveError:         entry.SaveError,
		Checking:          checking,
		CheckState:        entry.CheckState,
	}}, nil
}

// ListGitHubUpdates implements Interface. fino:req-fields 1=SkillIds
func (s skillhubServer) ListGitHubUpdates(ctx context.Context, in *pb.ListGitHubUpdatesRequest) (*pb.ListGitHubUpdatesResponse, error) {
	logs.Ctx(ctx).Debugw("ListGitHubUpdates")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid list_git_hub_updates request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if len(in.GetSkillIds()) > 100 {
		return nil, rpcError(ctx, "ListGitHubUpdates", service.ErrInvalid)
	}

	response := &pb.ListGitHubUpdatesResponse{}
	seen := make(map[string]bool)
	for _, id := range in.GetSkillIds() {
		if seen[id] {
			continue
		}

		seen[id] = true
		item, err := s.gitHubUpdateResponse(ctx, id)
		if err != nil {
			if errcode.IsPlatformNotFound(err) || errcode.IsPlatformBadRequest(err) {
				continue
			}
			return nil, err
		}

		response.Updates = append(response.Updates, item.Update)
	}
	return response, nil
}

// ListMcpServers implements Interface. fino:req-fields
func (s skillhubServer) ListMcpServers(ctx context.Context, in *pb.ListMcpServersRequest) (*pb.ListMcpServersResponse, error) {
	logs.Ctx(ctx).Debugw("ListMcpServers")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid list_mcp_servers request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if s.mcp == nil {
		return nil, rpcError(ctx, "ListMcpServers", service.ErrInvalid)
	}

	servers, err := s.mcp.List(ctx)
	if err != nil {
		return nil, rpcError(ctx, "ListMcpServers", err)
	}
	response := &pb.ListMcpServersResponse{}
	for _, server := range servers {
		response.Servers = append(response.Servers, mapper.ToMcpServerView(server))
	}
	return response, nil
}

// SaveMcpServer implements Interface. fino:req-fields 1=ServerId,2=Server
func (s skillhubServer) SaveMcpServer(ctx context.Context, in *pb.SaveMcpServerRequest) (*pb.SaveMcpServerResponse, error) {
	logs.Ctx(ctx).Debugw("SaveMcpServer")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid save_mcp_server request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if s.mcp == nil || in.GetServer() == nil {
		return nil, rpcError(ctx, "SaveMcpServer", service.ErrInvalid)
	}

	input := in.GetServer()

	server, err := s.mcp.Save(ctx, in.GetServerId(), service.McpInput{
		Name:        input.GetName(),
		Transport:   input.GetTransport(),
		Command:     input.GetCommand(),
		Args:        input.GetArgs(),
		URL:         input.GetUrl(),
		Description: input.GetDescription(),
		Env:         mapper.ToMcpVariables(input.GetEnv()),
		Headers:     mapper.ToMcpVariables(input.GetHeaders()),
	})
	if err != nil {
		return nil, rpcError(ctx, "SaveMcpServer", err)
	}

	return &pb.SaveMcpServerResponse{
		Server: mapper.ToMcpServerView(server),
	}, nil
}

// DeleteMcpServer implements Interface. fino:req-fields 1=ServerId
func (s skillhubServer) DeleteMcpServer(ctx context.Context, in *pb.DeleteMcpServerRequest) (*core.Null, error) {
	logs.Ctx(ctx).Debugw("DeleteMcpServer")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid delete_mcp_server request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if s.mcp == nil {
		return nil, rpcError(ctx, "DeleteMcpServer", service.ErrInvalid)
	}

	if err := s.mcp.Delete(ctx, in.GetServerId()); err != nil {
		return nil, rpcError(ctx, "DeleteMcpServer", err)
	}
	return &core.Null{}, nil
}

// TestMcpServer implements Interface. fino:req-fields 1=ServerId
func (s skillhubServer) TestMcpServer(ctx context.Context, in *pb.TestMcpServerRequest) (*pb.TestMcpServerResponse, error) {
	logs.Ctx(ctx).Debugw("TestMcpServer")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid test_mcp_server request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if s.mcp == nil {
		return nil, rpcError(ctx, "TestMcpServer", service.ErrInvalid)
	}

	tools, status, err := s.mcp.Test(ctx, in.GetServerId())
	if err != nil {
		return nil, rpcError(ctx, "TestMcpServer", err)
	}

	response := &pb.TestMcpServerResponse{Status: status}
	for _, tool := range tools {
		response.Tools = append(response.Tools, &pb.McpToolView{
			Name:        tool.Name,
			Description: tool.Description,
		})
	}

	return response, nil
}

// ScanMcpClients implements Interface. fino:req-fields
func (s skillhubServer) ScanMcpClients(ctx context.Context, in *pb.ScanMcpClientsRequest) (*pb.ScanMcpClientsResponse, error) {
	logs.Ctx(ctx).Debugw("ScanMcpClients")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid scan_mcp_clients request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if s.mcp == nil {
		return nil, rpcError(ctx, "ScanMcpClients", service.ErrInvalid)
	}

	sources, err := s.mcp.Scan()
	if err != nil {
		return nil, rpcError(ctx, "ScanMcpClients", err)
	}

	response := &pb.ScanMcpClientsResponse{}
	for _, source := range sources {
		item := &pb.McpScanSourceView{
			Client: source.Client,
			Path:   source.Path,
			Status: source.Status,
		}
		for _, candidate := range source.Candidates {
			item.Candidates = append(item.Candidates, &pb.McpImportCandidateView{
				Token:       candidate.Token,
				Client:      candidate.Client,
				Name:        candidate.Name,
				Transport:   candidate.Transport,
				Command:     candidate.Command,
				Url:         candidate.URL,
				ArgCount:    safecount.Int32(int64(candidate.ArgCount)),
				EnvNames:    candidate.EnvNames,
				HeaderNames: candidate.HeaderNames,
				Unsupported: candidate.Unsupported,
			})
		}
		response.Sources = append(response.Sources, item)
	}

	return response, nil
}

// ImportMcpCandidate implements Interface. fino:req-fields 1=Token
func (s skillhubServer) ImportMcpCandidate(ctx context.Context, in *pb.ImportMcpCandidateRequest) (*pb.SaveMcpServerResponse, error) {
	logs.Ctx(ctx).Debugw("ImportMcpCandidate")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid import_mcp_candidate request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if s.mcp == nil {
		return nil, rpcError(ctx, "ImportMcpCandidate", service.ErrInvalid)
	}

	server, err := s.mcp.Import(ctx, in.GetToken())
	if err != nil {
		return nil, rpcError(ctx, "ImportMcpCandidate", err)
	}
	return &pb.SaveMcpServerResponse{Server: mapper.ToMcpServerView(server)}, nil
}

// GetSkillhubMcp implements Interface. fino:req-fields 1=Client,2=ConfigDirectory
func (s skillhubServer) GetSkillhubMcp(ctx context.Context, in *pb.GetSkillhubMcpRequest) (*pb.GetSkillhubMcpResponse, error) {
	logs.Ctx(ctx).Debugw("GetSkillhubMcp")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid get_skillhub_mcp request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if s.mcpRuntime == nil {
		return &pb.GetSkillhubMcpResponse{SyncAvailable: s.mcp.SyncAvailable()}, nil
	}

	return s.mcpStatus(s.mcpRuntime.Status(), in.GetClient(), in.GetConfigDirectory()), nil
}

func (s skillhubServer) mcpStatus(status mcpserver.Status, client, directory string) *pb.GetSkillhubMcpResponse {
	response := &pb.GetSkillhubMcpResponse{
		Enabled:       status.Enabled,
		Port:          safecount.Int32(int64(status.Port)),
		Running:       status.Running,
		Token:         status.Token,
		Error:         status.Error,
		SyncAvailable: s.mcp.SyncAvailable(),
		Supported:     true,
		ConfigStatus:  "unavailable",
	}
	if s.mcpConfig != nil {
		mcpURL := "http://127.0.0.1:" + strconv.Itoa(status.Port) + "/mcp"
		response.ConfigStatus = s.mcpConfig.CheckSkillhub(client, directory, mcpURL, status.Token)
	}
	if s.mcpRuntime != nil {
		clients := s.mcpRuntime.ConnectedClients()
		response.ConnectedClients = make([]*pb.McpConnectedClientView, 0, len(clients))
		for _, item := range clients {
			response.ConnectedClients = append(response.ConnectedClients, &pb.McpConnectedClientView{
				Name:        item.Name,
				Version:     item.Version,
				ActiveCount: safecount.Int32(int64(item.ActiveCount)),
				LastSeenAt:  item.LastSeenAt.Format(time.RFC3339),
			})
		}
	}
	return response
}

// PreviewMcpSync implements Interface. fino:req-fields 1=ServerId,2=Clients,3=TakeoverClients,4=Remove
func (s skillhubServer) PreviewMcpSync(ctx context.Context, in *pb.PreviewMcpSyncRequest) (*pb.PreviewMcpSyncResponse, error) {
	logs.Ctx(ctx).Debugw("PreviewMcpSync")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid preview_mcp_sync request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if s.mcp == nil {
		return nil, rpcError(ctx, "PreviewMcpSync", service.ErrInvalid)
	}

	token, targets, err := s.mcp.PreviewSync(ctx, in.GetServerId(), in.GetClients(), in.GetTakeoverClients(), in.GetRemove())
	if err != nil {
		return nil, rpcError(ctx, "PreviewMcpSync", err)
	}

	response := &pb.PreviewMcpSyncResponse{Token: token}
	for _, target := range targets {
		response.Targets = append(response.Targets, &pb.McpSyncPreviewView{
			Client:          target.Client,
			Path:            target.Path,
			Status:          target.Status,
			ChangedFields:   target.ChangedFields,
			BackupDirectory: target.BackupDirectory,
		})
	}

	return response, nil
}

// ApplyMcpSync implements Interface. fino:req-fields 1=ServerId,2=Token
func (s skillhubServer) ApplyMcpSync(ctx context.Context, in *pb.ApplyMcpSyncRequest) (*pb.ApplyMcpSyncResponse, error) {
	logs.Ctx(ctx).Debugw("ApplyMcpSync")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid apply_mcp_sync request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if s.mcp == nil {
		return nil, rpcError(ctx, "ApplyMcpSync", service.ErrInvalid)
	}

	results, err := s.mcp.ApplySync(ctx, in.GetServerId(), in.GetToken())
	if err != nil {
		return nil, rpcError(ctx, "ApplyMcpSync", err)
	}

	response := &pb.ApplyMcpSyncResponse{}
	for _, result := range results {
		response.Results = append(response.Results, &pb.McpSyncResultView{
			Client:      result.Client,
			Status:      result.Status,
			OperationId: result.OperationID,
		})
	}

	return response, nil
}

// RestoreMcpSync implements Interface. fino:req-fields 1=ServerId,2=Client,3=OperationId
func (s skillhubServer) RestoreMcpSync(ctx context.Context, in *pb.RestoreMcpSyncRequest) (*pb.RestoreMcpSyncResponse, error) {
	logs.Ctx(ctx).Debugw("RestoreMcpSync")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid restore_mcp_sync request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if s.mcp == nil {
		return nil, rpcError(ctx, "RestoreMcpSync", service.ErrInvalid)
	}

	id, err := s.mcp.RestoreSync(ctx, in.GetServerId(), in.GetClient(), in.GetOperationId())
	if err != nil {
		return nil, rpcError(ctx, "RestoreMcpSync", err)
	}
	return &pb.RestoreMcpSyncResponse{OperationId: id}, nil
}

// ListMcpSyncHistory implements Interface. fino:req-fields 1=ServerId,2=BeforeOperationId
func (s skillhubServer) ListMcpSyncHistory(ctx context.Context, in *pb.ListMcpSyncHistoryRequest) (*pb.ListMcpSyncHistoryResponse, error) {
	logs.Ctx(ctx).Debugw("ListMcpSyncHistory")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid list_mcp_sync_history request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if s.mcp == nil {
		return nil, rpcError(ctx, "ListMcpSyncHistory", service.ErrInvalid)
	}

	items, next, err := s.mcp.SyncHistory(ctx, in.GetServerId(), in.GetBeforeOperationId())
	if err != nil {
		return nil, rpcError(ctx, "ListMcpSyncHistory", err)
	}

	response := &pb.ListMcpSyncHistoryResponse{NextBeforeOperationId: next}
	for _, item := range items {
		response.Operations = append(response.Operations, &pb.McpSyncHistoryView{
			Client:           item.Client,
			Path:             item.Path,
			Status:           item.Status,
			OperationId:      item.OperationID,
			CreateTime:       item.CreateTime,
			BackupAvailable:  item.BackupAvailable,
			RestoreAvailable: item.RestoreAvailable,
		})
	}

	return response, nil
}

// KeepMcpSyncConflict implements Interface. fino:req-fields 1=ServerId,2=Client,3=OperationId
func (s skillhubServer) KeepMcpSyncConflict(ctx context.Context, in *pb.KeepMcpSyncConflictRequest) (*core.Null, error) {
	logs.Ctx(ctx).Debugw("KeepMcpSyncConflict")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid keep_mcp_sync_conflict request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if s.mcp == nil {
		return nil, rpcError(ctx, "KeepMcpSyncConflict", service.ErrInvalid)
	}

	if err := s.mcp.KeepSyncConflict(ctx, in.GetServerId(), in.GetClient(), in.GetOperationId()); err != nil {
		return nil, rpcError(ctx, "KeepMcpSyncConflict", err)
	}
	return &core.Null{}, nil
}

// DeleteMcpSyncBackup implements Interface. fino:req-fields 1=ServerId,2=Client,3=OperationId
func (s skillhubServer) DeleteMcpSyncBackup(ctx context.Context, in *pb.DeleteMcpSyncBackupRequest) (*core.Null, error) {
	logs.Ctx(ctx).Debugw("DeleteMcpSyncBackup")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid delete_mcp_sync_backup request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if s.mcp == nil {
		return nil, rpcError(ctx, "DeleteMcpSyncBackup", service.ErrInvalid)
	}

	if err := s.mcp.DeleteSyncBackup(ctx, in.GetServerId(), in.GetClient(), in.GetOperationId()); err != nil {
		return nil, rpcError(ctx, "DeleteMcpSyncBackup", err)
	}
	return &core.Null{}, nil
}

// GetMcpAccess implements Interface. fino:req-fields
func (s skillhubServer) GetMcpAccess(ctx context.Context, in *pb.GetMcpAccessRequest) (*pb.McpAccessResponse, error) {
	logs.Ctx(ctx).Debugw("GetMcpAccess")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid get_mcp_access request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if s.mcp == nil || s.library == nil {
		return nil, rpcError(ctx, "GetMcpAccess", service.ErrInvalid)
	}

	enabled, err := s.library.McpMetadataWriteEnabled(ctx)
	if err != nil {
		return nil, rpcError(ctx, "GetMcpAccess", err)
	}
	return &pb.McpAccessResponse{MetadataWriteEnabled: enabled}, nil
}

// SetMcpAccess implements Interface. fino:req-fields 1=MetadataWriteEnabled
func (s skillhubServer) SetMcpAccess(ctx context.Context, in *pb.SetMcpAccessRequest) (*pb.McpAccessResponse, error) {
	logs.Ctx(ctx).Debugw("SetMcpAccess")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid set_mcp_access request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if s.mcp == nil || s.library == nil || in.MetadataWriteEnabled == nil {
		return nil, rpcError(ctx, "SetMcpAccess", service.ErrInvalid)
	}

	if err := s.library.SetMcpMetadataWriteEnabled(ctx, in.GetMetadataWriteEnabled()); err != nil {
		return nil, rpcError(ctx, "SetMcpAccess", err)
	}
	return &pb.McpAccessResponse{MetadataWriteEnabled: in.GetMetadataWriteEnabled()}, nil
}

// SetSkillhubMcp implements Interface. fino:req-fields 1=Enabled,2=Port,3=RotateToken
func (s skillhubServer) SetSkillhubMcp(ctx context.Context, in *pb.SetSkillhubMcpRequest) (*pb.GetSkillhubMcpResponse, error) {
	if in == nil || s.mcpRuntime == nil {
		return nil, rpcError(ctx, "SetSkillhubMcp", service.ErrInvalid)
	}

	var (
		status mcpserver.Status
		err    error
	)
	if in.GetRotateToken() {
		status, err = s.mcpRuntime.RotateToken()
	} else {
		status, err = s.mcpRuntime.Update(in.GetEnabled(), int(in.GetPort()))
	}
	if err != nil {
		return nil, errcode.WrapPlatformBadRequest(err, errorx.WithExtraMessage(err.Error()))
	}
	return s.mcpStatus(status, "", ""), nil
}

// TestSkillhubMcp implements Interface. fino:req-fields
func (s skillhubServer) TestSkillhubMcp(ctx context.Context, in *pb.TestSkillhubMcpRequest) (*pb.TestMcpServerResponse, error) {
	logs.Ctx(ctx).Debugw("TestSkillhubMcp")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid test_skillhub_mcp request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if s.mcpRuntime == nil {
		return &pb.TestMcpServerResponse{Status: "unavailable"}, nil
	}

	status := s.mcpRuntime.Status()
	if !status.Running {
		return &pb.TestMcpServerResponse{Status: "stopped"}, nil
	}
	tools, err := (mcpclient.Tester{}).Test(ctx, service.McpConnection{
		Transport: "http",
		URL:       "http://127.0.0.1:" + strconv.Itoa(status.Port) + "/mcp",
		Headers:   map[string]string{"Authorization": "Bearer " + status.Token},
	})
	if err != nil {
		result := "failed"
		if errors.Is(err, context.DeadlineExceeded) {
			result = "timeout"
		} else if errors.Is(err, service.ErrMcpAuthentication) {
			result = "authentication_failed"
		}
		return &pb.TestMcpServerResponse{Status: result}, nil
	}
	response := &pb.TestMcpServerResponse{Status: "ok"}
	for _, tool := range tools {
		response.Tools = append(response.Tools, &pb.McpToolView{
			Name:        tool.Name,
			Description: tool.Description,
		})
	}

	return response, nil
}

// ListProjectRecommendations implements Interface. fino:req-fields
func (s skillhubServer) ListProjectRecommendations(ctx context.Context, in *pb.ListProjectRecommendationsRequest) (*pb.ListProjectRecommendationsResponse, error) {
	logs.Ctx(ctx).Debugw("ListProjectRecommendations")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid list_project_recommendations request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	records, err := s.recommendations.List(ctx)
	if err != nil {
		return nil, rpcError(ctx, "ListProjectRecommendations", err)
	}

	views := make([]*pb.ProjectRecommendationSummaryView, 0, len(records))
	for _, record := range records {
		views = append(views, mapper.ToRecommendationSummaryView(record))
	}
	return &pb.ListProjectRecommendationsResponse{Recommendations: views}, nil
}

// GetProjectRecommendation implements Interface. fino:req-fields 1=RecommendationId,2=ProjectPath
func (s skillhubServer) GetProjectRecommendation(ctx context.Context, in *pb.GetProjectRecommendationRequest) (*pb.GetProjectRecommendationResponse, error) {
	logs.Ctx(ctx).Debugw("GetProjectRecommendation")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid get_project_recommendation request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	record, err := s.recommendations.Get(ctx, in.GetRecommendationId(), in.GetProjectPath())
	if err != nil {
		return nil, rpcError(ctx, "GetProjectRecommendation", err)
	}

	loadSkill := func(skillID string) *pb.SkillView {
		if s.library == nil {
			return nil
		}
		details, err := s.library.Detail(ctx, skillID)
		if err != nil {
			return nil
		}
		return s.skillView(details)
	}

	return &pb.GetProjectRecommendationResponse{
		Recommendation: mapper.ToRecommendationView(record, loadSkill),
	}, nil
}

// DismissProjectRecommendationItem implements Interface. fino:req-fields 1=RecommendationId,2=Kind,3=ItemKey,4=Dismissed
func (s skillhubServer) DismissProjectRecommendationItem(ctx context.Context, in *pb.DismissProjectRecommendationItemRequest) (*core.Null, error) {
	logs.Ctx(ctx).Debugw("DismissProjectRecommendationItem")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid dismiss_project_recommendation_item request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if err := s.recommendations.DismissItem(ctx, in.GetRecommendationId(), in.GetKind(), in.GetItemKey(), in.GetDismissed()); err != nil {
		return nil, rpcError(ctx, "DismissProjectRecommendationItem", err)
	}
	return &core.Null{}, nil
}

// DeleteProjectRecommendation implements Interface. fino:req-fields 1=RecommendationId
func (s skillhubServer) DeleteProjectRecommendation(ctx context.Context, in *pb.DeleteProjectRecommendationRequest) (*core.Null, error) {
	logs.Ctx(ctx).Debugw("DeleteProjectRecommendation")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid delete_project_recommendation request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if err := s.recommendations.Delete(ctx, in.GetRecommendationId()); err != nil {
		return nil, rpcError(ctx, "DeleteProjectRecommendation", err)
	}
	return &core.Null{}, nil
}

// GetRecommendationRunnerStatus implements Interface. fino:req-fields
func (s skillhubServer) GetRecommendationRunnerStatus(ctx context.Context, in *pb.GetRecommendationRunnerStatusRequest) (*pb.RecommendationRunnerStatusResponse, error) {
	logs.Ctx(ctx).Debugw("GetRecommendationRunnerStatus")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid get_recommendation_runner_status request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	resp := &pb.RecommendationRunnerStatusResponse{
		McpRunning:     s.mcpRuntime != nil && s.mcpRuntime.Status().Running,
		PromptTemplate: service.RecommendationPromptTemplate(),
	}
	if s.recommendationRunner == nil {
		return resp, nil
	}

	for _, agent := range s.recommendationRunner.AvailableAgents() {
		resp.AvailableAgents = append(resp.AvailableAgents, mapper.ToRecommendationAgentView(agent))
	}
	for _, task := range s.recommendationRunner.Tasks() {
		resp.Tasks = append(resp.Tasks, mapper.ToRecommendationTaskView(task))
	}
	return resp, nil
}

// StartProjectRecommendation implements Interface. fino:req-fields 1=ProjectPath,2=Agent
func (s skillhubServer) StartProjectRecommendation(ctx context.Context, in *pb.StartProjectRecommendationRequest) (*pb.RecommendationTaskView, error) {
	logs.Ctx(ctx).Debugw("StartProjectRecommendation")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid start_project_recommendation request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if s.recommendationRunner == nil {
		return nil, errcode.WrapPlatformBadRequest(errors.New("本机暂不支持自动执行 AI 推荐"))
	}

	task, err := s.recommendationRunner.Start(in.GetProjectPath(), in.GetAgent())
	if err != nil {
		return nil, rpcError(ctx, "StartProjectRecommendation", err)
	}
	return mapper.ToRecommendationTaskView(task), nil
}

// CancelProjectRecommendation implements Interface. fino:req-fields 1=ProjectPath
func (s skillhubServer) CancelProjectRecommendation(ctx context.Context, in *pb.CancelProjectRecommendationRequest) (*core.Null, error) {
	logs.Ctx(ctx).Debugw("CancelProjectRecommendation")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid cancel_project_recommendation request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if s.recommendationRunner == nil {
		return &core.Null{}, nil
	}

	if err := s.recommendationRunner.Cancel(in.GetProjectPath()); err != nil {
		return nil, rpcError(ctx, "CancelProjectRecommendation", err)
	}
	return &core.Null{}, nil
}

// GetProxySettings implements Interface. fino:req-fields
func (s skillhubServer) GetProxySettings(ctx context.Context, in *pb.GetProxySettingsRequest) (*pb.GetProxySettingsResponse, error) {
	logs.Ctx(ctx).Debugw("GetProxySettings")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid get_proxy_settings request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	settings, err := s.library.ProxySettings(ctx)
	if err != nil {
		return nil, rpcError(ctx, "GetProxySettings", err)
	}

	return &pb.GetProxySettingsResponse{
		Mode:                settings.Mode,
		ProxyUrl:            netproxy.MaskProxyURL(settings.ProxyURL),
		NoProxy:             settings.NoProxy,
		ApplyToSubprocesses: settings.ApplyToSubprocesses,
		GithubMirrorUrl:     settings.GitHubMirrorURL,
	}, nil
}

// SetProxySettings implements Interface. fino:req-fields 1=Mode,2=ProxyUrl,3=NoProxy,4=ApplyToSubprocesses,5=GithubMirrorUrl
func (s skillhubServer) SetProxySettings(ctx context.Context, in *pb.SetProxySettingsRequest) (*pb.GetProxySettingsResponse, error) {
	logs.Ctx(ctx).Debugw("SetProxySettings")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid set_proxy_settings request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	settings, err := s.library.SetProxySettings(ctx, netproxy.Config{
		Mode:                in.GetMode(),
		ProxyURL:            in.GetProxyUrl(),
		NoProxy:             in.GetNoProxy(),
		ApplyToSubprocesses: in.GetApplyToSubprocesses(),
		GitHubMirrorURL:     in.GetGithubMirrorUrl(),
	})
	if err != nil {
		return nil, rpcError(ctx, "SetProxySettings", err)
	}

	return &pb.GetProxySettingsResponse{
		Mode:                settings.Mode,
		ProxyUrl:            netproxy.MaskProxyURL(settings.ProxyURL),
		NoProxy:             settings.NoProxy,
		ApplyToSubprocesses: settings.ApplyToSubprocesses,
		GithubMirrorUrl:     settings.GitHubMirrorURL,
	}, nil
}

// TestProxyConnection implements Interface. fino:req-fields 1=Mode,2=ProxyUrl,3=NoProxy,4=Target,5=GithubMirrorUrl
func (s skillhubServer) TestProxyConnection(ctx context.Context, in *pb.TestProxyConnectionRequest) (*pb.TestProxyConnectionResponse, error) {
	logs.Ctx(ctx).Debugw("TestProxyConnection")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid test_proxy_connection request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	target := strings.ToLower(strings.TrimSpace(in.GetTarget()))
	var targetURL string
	switch target {
	case "", "github":
		target = "github"
		targetURL = "https://github.com"
	case "skills.sh":
		targetURL = "https://skills.sh/api/search?q=skill"
	default:
		return nil, rpcError(ctx, "TestProxyConnection", errors.New("不支持的测试目标"))
	}

	cfg, err := s.library.ResolveProxyTestConfig(ctx, netproxy.Config{
		Mode:            in.GetMode(),
		ProxyURL:        in.GetProxyUrl(),
		NoProxy:         in.GetNoProxy(),
		GitHubMirrorURL: in.GetGithubMirrorUrl(),
	})
	if err != nil {
		return nil, rpcError(ctx, "TestProxyConnection", err)
	}

	if target == "github" && cfg.GitHubMirrorURL != "" {
		targetURL = netproxy.ApplyGitHubMirror(targetURL, cfg.GitHubMirrorURL)
	}

	latency, testErr := netproxy.TestConnection(ctx, cfg, targetURL)
	if testErr != nil {
		return &pb.TestProxyConnectionResponse{
			Ok:     false,
			Target: target,
			Error:  testErr.Error(),
		}, nil
	}

	return &pb.TestProxyConnectionResponse{
		Ok:        true,
		LatencyMs: latency.Milliseconds(),
		Target:    target,
	}, nil
}

// PreviewDefaultLibraryImport implements Interface. fino:req-fields
func (s skillhubServer) PreviewDefaultLibraryImport(ctx context.Context, in *pb.PreviewDefaultLibraryImportRequest) (*pb.PreviewLibraryImportResponse, error) {
	logs.Ctx(ctx).Debugw("PreviewDefaultLibraryImport")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid preview_default_library_import request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}
	if len(s.defaultLibraryArchive) == 0 {
		return nil, rpcError(ctx, "PreviewDefaultLibraryImport", repo.ErrNotFound)
	}

	return previewBackupResponse(ctx, s.library, "PreviewDefaultLibraryImport", s.defaultLibraryArchive)
}

// GetSkillUsageSettings implements Interface. fino:req-fields
func (s skillhubServer) GetSkillUsageSettings(ctx context.Context, in *pb.GetSkillUsageSettingsRequest) (*pb.GetSkillUsageSettingsResponse, error) {
	logs.Ctx(ctx).Debugw("GetSkillUsageSettings")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid get_skill_usage_settings request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}
	if s.usage == nil {
		return nil, rpcError(ctx, "GetSkillUsageSettings", repo.ErrNotFound)
	}

	view, err := s.usage.Settings(ctx)
	if err != nil {
		return nil, rpcError(ctx, "GetSkillUsageSettings", err)
	}

	return mapper.ToUsageSettingsResponse(view), nil
}

// SetSkillUsageSettings implements Interface. fino:req-fields 1=Enabled,2=Clients,3=LookbackDays
func (s skillhubServer) SetSkillUsageSettings(ctx context.Context, in *pb.SetSkillUsageSettingsRequest) (*pb.GetSkillUsageSettingsResponse, error) {
	logs.Ctx(ctx).Debugw("SetSkillUsageSettings")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid set_skill_usage_settings request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}
	if s.usage == nil {
		return nil, rpcError(ctx, "SetSkillUsageSettings", repo.ErrNotFound)
	}

	view, err := s.usage.UpdateSettings(ctx, in.GetEnabled(), in.GetClients(), in.GetLookbackDays())
	if err != nil {
		return nil, rpcError(ctx, "SetSkillUsageSettings", err)
	}

	return mapper.ToUsageSettingsResponse(view), nil
}

// ScanSkillUsage implements Interface. fino:req-fields 1=Force
func (s skillhubServer) ScanSkillUsage(ctx context.Context, in *pb.ScanSkillUsageRequest) (*pb.ScanSkillUsageResponse, error) {
	logs.Ctx(ctx).Debugw("ScanSkillUsage")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid scan_skill_usage request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}
	if s.usage == nil {
		return nil, rpcError(ctx, "ScanSkillUsage", repo.ErrNotFound)
	}

	result, err := s.usage.Scan(ctx, in.GetForce())
	if err != nil {
		return nil, rpcError(ctx, "ScanSkillUsage", err)
	}

	return &pb.ScanSkillUsageResponse{
		Settings:     mapper.ToUsageSettingsResponse(result.Settings),
		NewEvents:    safecount.Int32(int64(result.NewEvents)),
		ScannedFiles: safecount.Int32(int64(result.ScannedFiles)),
	}, nil
}

// ClearSkillUsage implements Interface. fino:req-fields
func (s skillhubServer) ClearSkillUsage(ctx context.Context, in *pb.ClearSkillUsageRequest) (*pb.GetSkillUsageSettingsResponse, error) {
	logs.Ctx(ctx).Debugw("ClearSkillUsage")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid clear_skill_usage request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}
	if s.usage == nil {
		return nil, rpcError(ctx, "ClearSkillUsage", repo.ErrNotFound)
	}

	view, err := s.usage.Clear(ctx)
	if err != nil {
		return nil, rpcError(ctx, "ClearSkillUsage", err)
	}

	return mapper.ToUsageSettingsResponse(view), nil
}

// GetSkillUsageStats implements Interface. fino:req-fields 1=Days,2=Offset,3=GroupBy,4=WorkspacePath,5=WorkspaceScope,6=DayKey
func (s skillhubServer) GetSkillUsageStats(ctx context.Context, in *pb.GetSkillUsageStatsRequest) (*pb.GetSkillUsageStatsResponse, error) {
	logs.Ctx(ctx).Debugw("GetSkillUsageStats")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid get_skill_usage_stats request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}
	if s.usage == nil {
		return nil, rpcError(ctx, "GetSkillUsageStats", repo.ErrNotFound)
	}

	stats, err := s.usage.Stats(ctx, service.UsageStatsQuery{
		Days:           int(in.GetDays()),
		Offset:         int(in.GetOffset()),
		GroupBy:        in.GetGroupBy(),
		WorkspacePath:  in.GetWorkspacePath(),
		WorkspaceScope: in.GetWorkspaceScope(),
		DayKey:         in.GetDayKey(),
	})
	if err != nil {
		return nil, rpcError(ctx, "GetSkillUsageStats", err)
	}

	return mapper.ToUsageStatsResponse(stats), nil
}

// DeleteSkillUsageWorkspace implements Interface. fino:req-fields 1=WorkspacePath,2=WorkspaceScope
func (s skillhubServer) DeleteSkillUsageWorkspace(ctx context.Context, in *pb.DeleteSkillUsageWorkspaceRequest) (*pb.DeleteSkillUsageWorkspaceResponse, error) {
	logs.Ctx(ctx).Debugw("DeleteSkillUsageWorkspace")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid delete_skill_usage_workspace request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if s.usage == nil {
		return nil, rpcError(ctx, "DeleteSkillUsageWorkspace", repo.ErrNotFound)
	}

	count, err := s.usage.DeleteWorkspace(ctx, in.GetWorkspacePath(), in.GetWorkspaceScope())
	if err != nil {
		return nil, rpcError(ctx, "DeleteSkillUsageWorkspace", err)
	}

	return &pb.DeleteSkillUsageWorkspaceResponse{DeletedCount: count}, nil
}

// SetSkillUsageExclusion implements Interface. fino:req-fields 1=WorkspacePath,2=WorkspaceScope,3=Excluded
func (s skillhubServer) SetSkillUsageExclusion(ctx context.Context, in *pb.SetSkillUsageExclusionRequest) (*pb.GetSkillUsageSettingsResponse, error) {
	logs.Ctx(ctx).Debugw("SetSkillUsageExclusion")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid set_skill_usage_exclusion request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if s.usage == nil {
		return nil, rpcError(ctx, "SetSkillUsageExclusion", repo.ErrNotFound)
	}

	view, err := s.usage.SetExclusion(ctx, in.GetWorkspacePath(), in.GetWorkspaceScope(), in.GetExcluded())
	if err != nil {
		return nil, rpcError(ctx, "SetSkillUsageExclusion", err)
	}
	return mapper.ToUsageSettingsResponse(view), nil
}

// BindGitHubSource implements Interface. fino:req-fields 1=SkillId,2=Source
func (s skillhubServer) BindGitHubSource(ctx context.Context, in *pb.BindGitHubSourceRequest) (*pb.GetSkillResponse, error) {
	logs.Ctx(ctx).Debugw("BindGitHubSource")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid bind_git_hub_source request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	source := in.GetSource()
	if source == nil {
		return nil, rpcError(ctx, "BindGitHubSource", service.ErrInvalid)
	}

	details, err := s.library.BindGitHubSource(
		ctx,
		in.GetSkillId(),
		source.GetRepositoryUrl(),
		source.GetSkillPath(),
		source.GetRef(),
	)
	if err != nil {
		return nil, rpcError(ctx, "BindGitHubSource", err)
	}

	logs.Ctx(ctx).Infow("BindGitHubSource succeeded", "skill_id", in.GetSkillId())

	return &pb.GetSkillResponse{
		Skill: s.skillView(details),
	}, nil
}

// ListWorkspaceStatuses implements Interface. fino:req-fields 1=Directories
// ListWorkspaceStatuses implements Interface. fino:req-fields 1=Directories
func (s skillhubServer) ListWorkspaceStatuses(ctx context.Context, in *pb.ListWorkspaceStatusesRequest) (*pb.ListWorkspaceStatusesResponse, error) {
	logs.Ctx(ctx).Debugw("ListWorkspaceStatuses")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid list_workspace_statuses request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	statuses, err := s.library.ListWorkspaceStatuses(ctx, in.GetDirectories())
	if err != nil {
		return nil, rpcError(ctx, "ListWorkspaceStatuses", err)
	}

	updateCache := make(map[string]*pb.GitHubUpdateView)
	items := make([]*pb.WorkspaceSkillStatus, 0, len(statuses))
	for _, status := range statuses {
		item := &pb.WorkspaceSkillStatus{
			Directory:        status.Directory,
			Linked:           status.Linked,
			SkillId:          status.SkillID,
			SkillName:        status.SkillName,
			WorkspaceDigest:  status.WorkspaceDigest,
			TargetVersionId:  status.TargetVersionID,
			State:            status.State,
			Problem:          status.Problem,
			LibraryMatch:     status.LibraryMatch,
			LibrarySkillId:   status.LibrarySkillID,
			LibrarySkillName: status.LibrarySkillName,
			Error:            status.Error,
		}
		if status.Linked && status.SkillID != "" {
			cached, ok := updateCache[status.SkillID]
			if !ok {
				updateView, updateErr := s.gitHubUpdateResponse(ctx, status.SkillID)
				if updateErr == nil {
					cached = updateView.GetUpdate()
				} else if !errcode.IsPlatformNotFound(updateErr) && !errcode.IsPlatformBadRequest(updateErr) {
					return nil, updateErr
				}
				updateCache[status.SkillID] = cached
			}
			item.GithubUpdate = cached
		}
		items = append(items, item)
	}

	return &pb.ListWorkspaceStatusesResponse{
		Statuses: items,
	}, nil
}

// PreviewSkillhubMcpConfig implements Interface. fino:req-fields 1=Client,2=ConfigDirectory
func (s skillhubServer) PreviewSkillhubMcpConfig(ctx context.Context, in *pb.PreviewSkillhubMcpConfigRequest) (*pb.PreviewSkillhubMcpConfigResponse, error) {
	logs.Ctx(ctx).Debugw("PreviewSkillhubMcpConfig")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid preview_skillhub_mcp_config request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if s.mcpRuntime == nil || s.mcpConfig == nil {
		return nil, rpcError(ctx, "PreviewSkillhubMcpConfig", service.ErrInvalid)
	}

	status := s.mcpRuntime.Status()
	mcpURL := "http://127.0.0.1:" + strconv.Itoa(status.Port) + "/mcp"
	preview := s.mcpConfig.PreviewSkillhub(in.GetClient(), in.GetConfigDirectory(), mcpURL, status.Token)
	return &pb.PreviewSkillhubMcpConfigResponse{
		Client:         preview.Client,
		Path:           preview.Path,
		Status:         preview.Status,
		CurrentContent: preview.CurrentContent,
		NextContent:    preview.NextContent,
		BackupPath:     preview.BackupPath,
	}, nil
}

// ApplySkillhubMcpConfig implements Interface. fino:req-fields 1=Client,2=ConfigDirectory
func (s skillhubServer) ApplySkillhubMcpConfig(ctx context.Context, in *pb.ApplySkillhubMcpConfigRequest) (*pb.ApplySkillhubMcpConfigResponse, error) {
	logs.Ctx(ctx).Debugw("ApplySkillhubMcpConfig")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid apply_skillhub_mcp_config request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if s.mcpRuntime == nil || s.mcpConfig == nil {
		return nil, rpcError(ctx, "ApplySkillhubMcpConfig", service.ErrInvalid)
	}

	status := s.mcpRuntime.Status()
	mcpURL := "http://127.0.0.1:" + strconv.Itoa(status.Port) + "/mcp"
	result, err := s.mcpConfig.ApplySkillhub(in.GetClient(), in.GetConfigDirectory(), mcpURL, status.Token)
	if err != nil {
		return nil, rpcError(ctx, "ApplySkillhubMcpConfig", err)
	}

	return &pb.ApplySkillhubMcpConfigResponse{
		Client:       result.Client,
		Path:         result.Path,
		ConfigStatus: result.ConfigStatus,
		BackupPath:   result.BackupPath,
	}, nil
}

// ListWorkspaceUpdates implements Interface. fino:req-fields 1=Directory
func (s skillhubServer) ListWorkspaceUpdates(ctx context.Context, in *pb.ListWorkspaceUpdatesRequest) (*pb.ListWorkspaceUpdatesResponse, error) {
	logs.Ctx(ctx).Debugw("ListWorkspaceUpdates")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid list_workspace_updates request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	items, err := s.library.ListWorkspaceUpdates(in.GetDirectory())
	if err != nil {
		return nil, rpcError(ctx, "ListWorkspaceUpdates", err)
	}

	response := &pb.ListWorkspaceUpdatesResponse{}
	for _, item := range items {
		response.Items = append(response.Items, &pb.WorkspaceUpdateItem{
			Id:        item.ID,
			Directory: item.Directory,
			UpdatedAt: item.UpdatedAt.Format(time.RFC3339Nano),
			Restored:  item.Restored,
		})
	}
	return response, nil
}

// RestoreWorkspaceUpdate implements Interface. fino:req-fields 1=Directory,2=Id
func (s skillhubServer) RestoreWorkspaceUpdate(ctx context.Context, in *pb.RestoreWorkspaceUpdateRequest) (*pb.GetWorkspaceLinkResponse, error) {
	logs.Ctx(ctx).Debugw("RestoreWorkspaceUpdate")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid restore_workspace_update request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	result, err := s.library.RestoreWorkspaceUpdate(ctx, in.GetDirectory(), in.GetId())
	if err != nil {
		return nil, rpcError(ctx, "RestoreWorkspaceUpdate", err)
	}

	return mapper.ToWorkspaceLinkResponse(result), nil
}

// GetGlobalInstructions implements Interface. fino:req-fields
func (s skillhubServer) GetGlobalInstructions(ctx context.Context, in *pb.GetGlobalInstructionsRequest) (*pb.GetGlobalInstructionsResponse, error) {
	logs.Ctx(ctx).Debugw("GetGlobalInstructions")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid get_global_instructions request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if s.globalInstructions == nil {
		return nil, rpcError(ctx, "GetGlobalInstructions", service.ErrInvalid)
	}

	state, err := s.globalInstructions.Get()
	if err != nil {
		return nil, rpcError(ctx, "GetGlobalInstructions", err)
	}

	return mapper.ToGlobalInstructionsResponse(state), nil
}

// SaveGlobalInstructions implements Interface. fino:req-fields 1=Content
func (s skillhubServer) SaveGlobalInstructions(ctx context.Context, in *pb.SaveGlobalInstructionsRequest) (*pb.GetGlobalInstructionsResponse, error) {
	logs.Ctx(ctx).Debugw("SaveGlobalInstructions")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid save_global_instructions request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if s.globalInstructions == nil {
		return nil, rpcError(ctx, "SaveGlobalInstructions", service.ErrInvalid)
	}

	state, err := s.globalInstructions.Save(in.GetContent())
	if err != nil {
		return nil, rpcError(ctx, "SaveGlobalInstructions", err)
	}

	return mapper.ToGlobalInstructionsResponse(state), nil
}

// PreviewGlobalInstructionsSync implements Interface. fino:req-fields 1=Clients,2=Mode
func (s skillhubServer) PreviewGlobalInstructionsSync(ctx context.Context, in *pb.PreviewGlobalInstructionsSyncRequest) (*pb.PreviewGlobalInstructionsSyncResponse, error) {
	logs.Ctx(ctx).Debugw("PreviewGlobalInstructionsSync")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid preview_global_instructions_sync request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if s.globalInstructions == nil {
		return nil, rpcError(ctx, "PreviewGlobalInstructionsSync", service.ErrInvalid)
	}

	diffs, err := s.globalInstructions.Preview(in.GetClients(), in.GetMode())
	if err != nil {
		return nil, rpcError(ctx, "PreviewGlobalInstructionsSync", err)
	}

	out := make([]*pb.GlobalInstructionDiff, 0, len(diffs))
	for _, diff := range diffs {
		out = append(out, &pb.GlobalInstructionDiff{
			Client:         diff.Client,
			Label:          diff.Label,
			Path:           diff.Path,
			Status:         diff.Status,
			CurrentContent: diff.CurrentContent,
			NextContent:    diff.NextContent,
			BackupPath:     diff.BackupPath,
			Warning:        diff.Warning,
		})
	}
	return &pb.PreviewGlobalInstructionsSyncResponse{Diffs: out}, nil
}

// ApplyGlobalInstructionsSync implements Interface. fino:req-fields 1=Clients,2=Mode,3=ExpectedRevision
func (s skillhubServer) ApplyGlobalInstructionsSync(ctx context.Context, in *pb.ApplyGlobalInstructionsSyncRequest) (*pb.ApplyGlobalInstructionsSyncResponse, error) {
	logs.Ctx(ctx).Debugw("ApplyGlobalInstructionsSync")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid apply_global_instructions_sync request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if s.globalInstructions == nil {
		return nil, rpcError(ctx, "ApplyGlobalInstructionsSync", service.ErrInvalid)
	}

	targets, err := s.globalInstructions.Apply(in.GetClients(), in.GetMode(), in.GetExpectedRevision())
	if err != nil {
		return nil, rpcError(ctx, "ApplyGlobalInstructionsSync", err)
	}

	return &pb.ApplyGlobalInstructionsSyncResponse{
		Targets: mapper.ToGlobalInstructionTargets(targets),
	}, nil
}

// RestoreGlobalInstructionsSync implements Interface. fino:req-fields 1=Client,2=BackupPath
func (s skillhubServer) RestoreGlobalInstructionsSync(ctx context.Context, in *pb.RestoreGlobalInstructionsSyncRequest) (*pb.GlobalInstructionTarget, error) {
	logs.Ctx(ctx).Debugw("RestoreGlobalInstructionsSync")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid restore_global_instructions_sync request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if s.globalInstructions == nil {
		return nil, rpcError(ctx, "RestoreGlobalInstructionsSync", service.ErrInvalid)
	}

	target, err := s.globalInstructions.Restore(in.GetClient(), in.GetBackupPath())
	if err != nil {
		return nil, rpcError(ctx, "RestoreGlobalInstructionsSync", err)
	}

	return mapper.ToGlobalInstructionTarget(target), nil
}

// GetAppInfo implements Interface. fino:req-fields
func (s skillhubServer) GetAppInfo(ctx context.Context, in *pb.GetAppInfoRequest) (*pb.GetAppInfoResponse, error) {
	logs.Ctx(ctx).Debugw("GetAppInfo")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid get_app_info request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	info := s.appUpdate.Info()
	return &pb.GetAppInfoResponse{
		Version:         info.Version,
		GitHash:         info.GitHash,
		BuildTime:       info.BuildTime,
		Platform:        info.Platform,
		Arch:            info.Arch,
		IsDesktop:       info.IsDesktop,
		UpdateSupported: info.UpdateSupported,
		ReleasesUrl:     info.ReleasesURL,
	}, nil
}

// CheckAppUpdate implements Interface. fino:req-fields
func (s skillhubServer) CheckAppUpdate(ctx context.Context, in *pb.CheckAppUpdateRequest) (*pb.CheckAppUpdateResponse, error) {
	logs.Ctx(ctx).Debugw("CheckAppUpdate")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid check_app_update request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}
	if s.appUpdate == nil {
		return nil, errcode.NewPlatformServiceUnavailable(errorx.WithExtraMessage("更新检查服务未初始化"))
	}

	result, err := s.appUpdate.CheckUpdate(ctx)
	if err != nil {
		if errors.Is(err, service.ErrUpdateRateLimited) {
			return nil, errcode.WrapPlatformTooManyRequests(err, errorx.WithExtraMessage(err.Error()))
		}
		return nil, errcode.WrapPlatformBadGateway(err, errorx.WithExtraMessage(err.Error()))
	}

	return &pb.CheckAppUpdateResponse{
		CurrentVersion: result.CurrentVersion,
		LatestVersion:  result.LatestVersion,
		HasUpdate:      result.HasUpdate,
		ReleaseUrl:     result.ReleaseURL,
		DownloadUrl:    result.DownloadURL,
		ReleaseNotes:   result.ReleaseNotes,
		PublishedAt:    result.PublishedAt,
		CheckedAt:      result.CheckedAt,
		Mode:           result.Mode,
	}, nil
}

// InstallAppUpdate implements Interface. fino:req-fields
func (s skillhubServer) InstallAppUpdate(ctx context.Context, in *pb.InstallAppUpdateRequest) (*pb.AppUpdateStatusResponse, error) {
	logs.Ctx(ctx).Debugw("InstallAppUpdate")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid install_app_update request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}
	if s.appUpdate == nil {
		return nil, errcode.NewPlatformServiceUnavailable(errorx.WithExtraMessage("更新服务未初始化"))
	}

	status, err := s.appUpdate.StartInstall(ctx)
	if err != nil {
		if errors.Is(err, service.ErrSelfUpdateUnsupported) || errors.Is(err, service.ErrNoPendingUpdate) {
			return nil, errcode.WrapPlatformBadRequest(err, errorx.WithExtraMessage(err.Error()))
		}
		return nil, errcode.WrapPlatformBadGateway(err, errorx.WithExtraMessage(err.Error()))
	}

	return mapper.ToAppUpdateStatusResponse(status), nil
}

// GetAppUpdateStatus implements Interface. fino:req-fields
func (s skillhubServer) GetAppUpdateStatus(ctx context.Context, in *pb.GetAppUpdateStatusRequest) (*pb.AppUpdateStatusResponse, error) {
	logs.Ctx(ctx).Debugw("GetAppUpdateStatus")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid get_app_update_status request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	return mapper.ToAppUpdateStatusResponse(s.appUpdate.Status()), nil
}

// RelaunchApp implements Interface. fino:req-fields
func (s skillhubServer) RelaunchApp(ctx context.Context, in *pb.RelaunchAppRequest) (*core.Null, error) {
	logs.Ctx(ctx).Debugw("RelaunchApp")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid relaunch_app request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}
	if s.appUpdate == nil {
		return nil, errcode.NewPlatformServiceUnavailable(errorx.WithExtraMessage("更新服务未初始化"))
	}

	if err := s.appUpdate.Relaunch(); err != nil {
		return nil, errcode.WrapPlatformBadRequest(err, errorx.WithExtraMessage(err.Error()))
	}

	return &core.Null{}, nil
}

// GetDiscoveryCatalog implements Interface. fino:req-fields 1=Kind,2=Slug
func (s skillhubServer) GetDiscoveryCatalog(ctx context.Context, in *pb.GetDiscoveryCatalogRequest) (*pb.GetDiscoveryCatalogResponse, error) {
	logs.Ctx(ctx).Debugw("GetDiscoveryCatalog")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid get_discovery_catalog request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	return getDiscoveryCatalog(ctx, in.GetKind(), in.GetSlug())
}

// SyncSkillName implements Interface. fino:req-fields 1=SkillId,2=Name,3=RenameWorkspaces
func (s skillhubServer) SyncSkillName(ctx context.Context, in *pb.SyncSkillNameRequest) (*pb.SyncSkillNameResponse, error) {
	logs.Ctx(ctx).Debugw("SyncSkillName")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid sync_skill_name request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	result, err := s.library.SyncSkillName(ctx, in.GetSkillId(), in.GetName(), in.GetRenameWorkspaces())
	if err != nil {
		return nil, rpcError(ctx, "SyncSkillName", err)
	}

	logs.Ctx(ctx).Infow("SyncSkillName succeeded",
		"skill_id", in.GetSkillId(),
		"name", result.Details.Skill.Name,
		"renamed_count", len(result.RenamedDirectories),
		"skipped_count", len(result.SkippedDirectories),
	)

	return &pb.SyncSkillNameResponse{
		Skill:              s.skillView(result.Details),
		LinkedDirectories:  result.LinkedDirectories,
		RenamedDirectories: result.RenamedDirectories,
		SkippedDirectories: result.SkippedDirectories,
	}, nil
}

// PreviewArchiveUrl implements Interface. fino:req-fields 1=ArchiveUrl
func (s skillhubServer) PreviewArchiveUrl(ctx context.Context, in *pb.PreviewArchiveUrlRequest) (*pb.PreviewArchiveUrlResponse, error) {
	logs.Ctx(ctx).Debugw("PreviewArchiveUrl")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid preview_archive_url request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	preview, err := s.library.PreviewArchiveURL(ctx, in.GetArchiveUrl())
	if err != nil {
		return nil, rpcError(ctx, "PreviewArchiveUrl", err)
	}

	return &pb.PreviewArchiveUrlResponse{
		UploadId:     preview.Upload.ID,
		Skills:       mapper.ToCandidateViews(preview.Upload.Items),
		ArchiveUrl:   preview.ArchiveURL,
		Etag:         preview.ETag,
		LastModified: preview.LastModified,
	}, nil
}

// CommitArchiveUrl implements Interface. fino:req-fields 1=UploadId,2=ArchiveUrl,3=SkillPaths,4=TargetSkillId,5=MakeDefault,6=CreateSeparate,7=Etag,8=LastModified,11=Metadata
func (s skillhubServer) CommitArchiveUrl(ctx context.Context, in *pb.CommitArchiveUrlRequest) (*pb.ImportSkillResponse, error) {
	logs.Ctx(ctx).Debugw("CommitArchiveUrl")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid commit_archive_url request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	result, err := s.library.CommitArchiveURL(
		ctx,
		in.GetUploadId(),
		in.GetArchiveUrl(),
		in.GetTargetSkillId(),
		in.GetSkillPaths(),
		service.ArchiveURLImportOptions{
			MakeDefault:    in.GetMakeDefault(),
			CreateSeparate: in.GetCreateSeparate(),
			ETag:           in.GetEtag(),
			LastModified:   in.GetLastModified(),
			Metadata:       mapper.ToImportMetadata(in.GetMetadata()),
		},
	)
	if err != nil {
		return nil, rpcError(ctx, "CommitArchiveUrl", err)
	}
	return mapper.ToImportSkillResponse(result, failureMessage), nil
}

// CheckArchiveUrlUpdate implements Interface. fino:req-fields 1=SkillId
func (s skillhubServer) CheckArchiveUrlUpdate(ctx context.Context, in *pb.CheckArchiveUrlUpdateRequest) (*pb.CheckArchiveUrlUpdateResponse, error) {
	logs.Ctx(ctx).Debugw("CheckArchiveUrlUpdate")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid check_archive_url_update request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	result, err := s.library.CheckArchiveURLUpdate(ctx, in.GetSkillId())
	if err != nil {
		return nil, rpcError(ctx, "CheckArchiveUrlUpdate", err)
	}

	response := &pb.CheckArchiveUrlUpdateResponse{
		State:        result.State,
		Etag:         result.ETag,
		LastModified: result.LastModified,
		Message:      result.Message,
	}
	if result.Upload != nil {
		response.UploadId = result.Upload.ID
		response.Skills = mapper.ToCandidateViews(result.Upload.Items)
	}
	return response, nil
}

// ListWorkspaces implements Interface. fino:req-fields
func (s skillhubServer) ListWorkspaces(ctx context.Context, in *pb.ListWorkspacesRequest) (*pb.ListWorkspacesResponse, error) {
	logs.Ctx(ctx).Debugw("ListWorkspaces")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid list_workspaces request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	items, err := s.workspaces.List(ctx)
	if err != nil {
		return nil, rpcError(ctx, "ListWorkspaces", err)
	}

	return &pb.ListWorkspacesResponse{
		Items: mapper.ToWorkspaceItemViews(items),
	}, nil
}

// CreateWorkspace implements Interface. fino:req-fields 1=Id,2=Name,3=Scope,4=Path,5=ExtraDirectories,6=ProjectRoot,7=Icon,8=IconColor,9=SortOrder
func (s skillhubServer) CreateWorkspace(ctx context.Context, in *pb.CreateWorkspaceRequest) (*pb.WorkspaceView, error) {
	logs.Ctx(ctx).Debugw("CreateWorkspace")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid create_workspace request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	created, err := s.workspaces.Create(ctx, service.WorkspaceItem{
		ID:               in.GetId(),
		Name:             in.GetName(),
		Scope:            in.GetScope(),
		Path:             in.GetPath(),
		ExtraDirectories: in.GetExtraDirectories(),
		ProjectRoot:      in.GetProjectRoot(),
		Icon:             in.GetIcon(),
		IconColor:        in.GetIconColor(),
		SortOrder:        in.GetSortOrder(),
	})
	if err != nil {
		return nil, rpcError(ctx, "CreateWorkspace", err)
	}

	return mapper.ToWorkspaceItemView(created), nil
}

// UpdateWorkspace implements Interface. fino:req-fields 1=Id,2=Name,3=Scope,4=Path,5=ExtraDirectories,6=ProjectRoot,7=Icon,8=IconColor,9=SortOrder
func (s skillhubServer) UpdateWorkspace(ctx context.Context, in *pb.UpdateWorkspaceRequest) (*pb.WorkspaceView, error) {
	logs.Ctx(ctx).Debugw("UpdateWorkspace")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid update_workspace request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	updated, err := s.workspaces.Update(ctx, service.WorkspaceItem{
		ID:               in.GetId(),
		Name:             in.GetName(),
		Scope:            in.GetScope(),
		Path:             in.GetPath(),
		ExtraDirectories: in.GetExtraDirectories(),
		ProjectRoot:      in.GetProjectRoot(),
		Icon:             in.GetIcon(),
		IconColor:        in.GetIconColor(),
		SortOrder:        in.GetSortOrder(),
	})
	if err != nil {
		return nil, rpcError(ctx, "UpdateWorkspace", err)
	}

	return mapper.ToWorkspaceItemView(updated), nil
}

// DeleteWorkspace implements Interface. fino:req-fields 1=Id
func (s skillhubServer) DeleteWorkspace(ctx context.Context, in *pb.DeleteWorkspaceRequest) (*core.Null, error) {
	logs.Ctx(ctx).Debugw("DeleteWorkspace")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid delete_workspace request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	if err := s.workspaces.Delete(ctx, in.GetId()); err != nil {
		return nil, rpcError(ctx, "DeleteWorkspace", err)
	}

	return &core.Null{}, nil
}

// ReplaceWorkspaces implements Interface. fino:req-fields 1=Items
func (s skillhubServer) ReplaceWorkspaces(ctx context.Context, in *pb.ReplaceWorkspacesRequest) (*pb.ListWorkspacesResponse, error) {
	logs.Ctx(ctx).Debugw("ReplaceWorkspaces")
	if in == nil {
		logs.Ctx(ctx).Warnw("invalid replace_workspaces request", "reason", "request_missing")
		return nil, errcode.NewSkillhubRequestMissing()
	}

	saved, err := s.workspaces.Replace(ctx, mapper.ToWorkspaceItems(in.GetItems()))
	if err != nil {
		return nil, rpcError(ctx, "ReplaceWorkspaces", err)
	}

	return &pb.ListWorkspacesResponse{
		Items: mapper.ToWorkspaceItemViews(saved),
	}, nil
}

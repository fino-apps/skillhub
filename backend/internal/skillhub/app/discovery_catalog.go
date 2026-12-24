package app

import (
	"context"
	"io"
	"net/http"
	"regexp"
	"strings"

	pb "github.com/fino-apps/skillhub/go/skillhub/v1"
	"golang.org/x/net/html"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

var catalogSlug = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$`)

func getDiscoveryCatalog(ctx context.Context, kind, slug string) (*pb.GetDiscoveryCatalogResponse, error) {
	var path string
	switch kind {
	case "topics":
		path = "/topic"
	case "official":
		path = "/official"
	case "topic":
		if catalogSlug.MatchString(slug) {
			path = "/topic/" + slug
		}
	case "creator":
		if catalogSlug.MatchString(slug) {
			path = "/" + slug
		}
	}
	if path == "" {
		return nil, status.Error(codes.InvalidArgument, "无效的发现目录")
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://www.skills.sh"+path, nil)
	if err != nil {
		return nil, status.Error(codes.Internal, "无法创建目录请求")
	}
	resp, err := discoveryClient.Do(req)
	if err != nil {
		return nil, status.Error(codes.Unavailable, "无法连接 skills.sh，请稍后重试")
	}
	defer func() {
		_ = resp.Body.Close()
	}()
	if resp.StatusCode != http.StatusOK || resp.Request.URL.Path != path {
		return nil, status.Error(codes.Unavailable, "skills.sh 目录暂不可用")
	}

	doc, err := html.Parse(io.LimitReader(resp.Body, 8<<20))
	if err != nil {
		return nil, status.Error(codes.Unavailable, "无法读取 skills.sh 目录")
	}
	result := parseDiscoveryCatalog(doc, kind, slug)
	if len(result.Items) == 0 {
		return nil, status.Error(codes.Unavailable, "无法解析 skills.sh 目录，请稍后重试")
	}
	return result, nil
}

func parseDiscoveryCatalog(doc *html.Node, kind, slug string) *pb.GetDiscoveryCatalogResponse {
	result := &pb.GetDiscoveryCatalogResponse{}
	main := firstCatalogNode(doc, "main")
	if main == nil {
		return result
	}
	result.Title = catalogText(firstCatalogNode(main, "h1"))
	seen := make(map[string]bool)
	var walk func(*html.Node)
	walk = func(node *html.Node) {
		if node.Type == html.ElementNode && node.Data == "a" {
			var href string
			for _, attr := range node.Attr {
				if attr.Key == "href" {
					href = attr.Val
				}
			}
			parts := strings.Split(strings.Trim(href, "/"), "/")
			item := &pb.DiscoveryCatalogItem{}
			switch {
			case kind == "topics" && len(parts) == 2 && parts[0] == "topic":
				item.Id = parts[1]
				item.Title = catalogText(firstCatalogNode(node, "h2"))
				paragraphs := catalogNodes(node, "p")
				if len(paragraphs) > 0 {
					item.Description = catalogText(paragraphs[0])
				}
				if len(paragraphs) > 1 {
					item.Count = catalogText(paragraphs[1])
				}
			case kind == "official" && len(parts) == 1:
				spans := catalogNodes(node, "span")
				divs := catalogNodes(node, "div")
				if len(spans) >= 2 && len(divs) >= 3 {
					item.Id = parts[0]
					item.Title = catalogText(spans[0])
					item.Description = catalogText(spans[1])
					item.Detail = catalogText(divs[len(divs)-2])
					item.Count = catalogText(divs[len(divs)-1])
				}
			case kind == "topic" && len(parts) == 3:
				item.Id = strings.Join(parts, "/")
				item.Title = catalogText(firstCatalogNode(node, "h3"))
				paragraphs := catalogNodes(node, "p")
				if len(paragraphs) > 1 {
					item.Description = catalogText(paragraphs[1])
				}
			case kind == "creator" && len(parts) == 2 && parts[0] == slug:
				item.Id = strings.Join(parts, "/")
				item.Title = catalogText(firstCatalogNode(node, "h3"))
				item.Description = catalogText(firstCatalogNode(node, "p"))
				item.Count = catalogText(firstCatalogNode(node, "span"))
			}
			if item.Id != "" && item.Title != "" && !seen[item.Id] {
				seen[item.Id] = true
				result.Items = append(result.Items, item)
			}
		}
		for child := node.FirstChild; child != nil; child = child.NextSibling {
			walk(child)
		}
	}
	walk(main)
	return result
}

func catalogNodes(node *html.Node, tag string) []*html.Node {
	var nodes []*html.Node
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if n.Type == html.ElementNode && n.Data == tag {
			nodes = append(nodes, n)
		}
		for child := n.FirstChild; child != nil; child = child.NextSibling {
			walk(child)
		}
	}
	walk(node)
	return nodes
}

func firstCatalogNode(node *html.Node, tag string) *html.Node {
	if nodes := catalogNodes(node, tag); len(nodes) > 0 {
		return nodes[0]
	}
	return nil
}

func catalogText(node *html.Node) string {
	if node == nil {
		return ""
	}
	var text strings.Builder
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if n.Type == html.TextNode {
			text.WriteString(n.Data)
		}
		for child := n.FirstChild; child != nil; child = child.NextSibling {
			walk(child)
		}
	}
	walk(node)
	return strings.TrimSpace(text.String())
}

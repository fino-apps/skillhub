import { BookOpen, BriefcaseBusiness, Brush, ChartNoAxesColumn, Code, Dumbbell, FlaskConical, Folder, Globe, GraduationCap, Heart, Lightbulb, Music, Notebook, Palette, PawPrint, Plane, Scale, Settings, ShoppingBag, Sparkles, Stethoscope, Terminal, Wrench, type LucideIcon } from "lucide-react";

export const projectIcons: { id: string; label: string; icon: LucideIcon }[] = [
  { id: "folder", label: "文件夹", icon: Folder },
  { id: "code", label: "代码", icon: Code },
  { id: "terminal", label: "终端", icon: Terminal },
  { id: "book", label: "阅读", icon: BookOpen },
  { id: "education", label: "学习", icon: GraduationCap },
  { id: "work", label: "工作", icon: BriefcaseBusiness },
  { id: "idea", label: "创意", icon: Lightbulb },
  { id: "design", label: "设计", icon: Palette },
  { id: "art", label: "绘画", icon: Brush },
  { id: "chart", label: "统计", icon: ChartNoAxesColumn },
  { id: "notes", label: "笔记", icon: Notebook },
  { id: "world", label: "世界", icon: Globe },
  { id: "travel", label: "旅行", icon: Plane },
  { id: "music", label: "音乐", icon: Music },
  { id: "health", label: "医疗", icon: Stethoscope },
  { id: "fitness", label: "运动", icon: Dumbbell },
  { id: "science", label: "科学", icon: FlaskConical },
  { id: "law", label: "法律", icon: Scale },
  { id: "shopping", label: "购物", icon: ShoppingBag },
  { id: "pets", label: "宠物", icon: PawPrint },
  { id: "love", label: "喜爱", icon: Heart },
  { id: "tools", label: "工具", icon: Wrench },
  { id: "settings", label: "设置", icon: Settings },
  { id: "sparkles", label: "灵感", icon: Sparkles },
];

export const projectIconColors = [
  { id: "default", label: "默认" }, { id: "red", label: "红色" },
  { id: "orange", label: "橙色" }, { id: "yellow", label: "黄色" },
  { id: "green", label: "绿色" }, { id: "blue", label: "蓝色" },
  { id: "purple", label: "紫色" }, { id: "pink", label: "粉色" },
] as const;

export function ProjectIcon({ icon, color, size = 16 }: { icon?: string; color?: string; size?: number }) {
  const definition = projectIcons.find((item) => `lucide:${item.id}` === icon);
  const selectedColor = projectIconColors.find((item) => item.id === color)?.id ?? "default";
  if (icon && !icon.startsWith("lucide:")) return <span aria-hidden="true">{icon}</span>;
  const Icon = definition?.icon ?? Folder;
  return <Icon size={size} strokeWidth={1.7} className={`project-icon-color-${selectedColor}`} aria-hidden="true" />;
}

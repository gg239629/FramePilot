import { Button, Dropdown } from "antd";
import { Menu, Moon, Settings, Sun } from "lucide-react";
import { useContext } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { SettingsDrawer } from "../features/providers/SettingsDrawer";
import { HealthBadge } from "./HealthBadge";
import { ThemeContext } from "../design/AppearanceProvider";
import styles from "./AppTopbar.module.css";

const sections = [
  { id: "home", path: "/", label: "工作台" },
  { id: "recommendation", path: "/ads/recommendation", label: "广告投放" },
  { id: "library", path: "/library", label: "资产库" },
  { id: "forge", path: "/suite-forge", label: "套图工坊" },
  { id: "patterns", path: "/patterns", label: "花型工坊" },
  { id: "models", path: "/models", label: "模特库" },
] as const;

export type AppTopbarSection = typeof sections[number]["id"] | "workbench" | "drafts";

interface AppTopbarProps {
  current: AppTopbarSection;
  settingsOpen: boolean;
  onSettingsOpenChange: (open: boolean) => void;
}

export function AppTopbar({ current, settingsOpen, onSettingsOpenChange }: AppTopbarProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const { mode, selectMode } = useContext(ThemeContext);
  const active = current === "drafts" ? "patterns" : current === "workbench" ? "home" : current;
  const project = current === "workbench"
    ? location.pathname.split("/")[2]
    : new URLSearchParams(location.search).get("project");
  const delivery = new URLSearchParams(location.search);
  delivery.set("delivery", "1");
  delivery.delete("review");
  delivery.delete("media");
  const links = sections.map((item) => ({
    ...item,
    target: current === "workbench" && item.id === "recommendation"
      ? location.pathname + "?" + delivery
      : project && item.path.startsWith("/ads/")
      ? item.path + "?project=" + encodeURIComponent(project)
      : item.path,
  }));

  return (
    <header className={styles.topbar}>
      <Link to="/" className={styles.brand}>
        <span className={styles.brandMark} aria-hidden />
        FramePilot
      </Link>
      <nav className={styles.navigation} aria-label="全局导航">
        {links.map(({ id, label, target }) => (
          <Link key={id} to={target} aria-current={active === id ? "page" : undefined}>
            {label}
          </Link>
        ))}
      </nav>
      <div className={styles.actions}>
        <HealthBadge />
        <div className={styles.themeSwitch} role="group" aria-label="外观主题">
          <button type="button" aria-label="日间模式" title="日间模式" aria-pressed={mode === "light"} onClick={() => selectMode("light")}>
            <Sun size={16} />
          </button>
          <button type="button" aria-label="夜间模式" title="夜间模式" aria-pressed={mode === "dark"} onClick={() => selectMode("dark")}>
            <Moon size={15} />
          </button>
        </div>
        <Button type="text" aria-label="设置" icon={<Settings size={17} />} onClick={() => onSettingsOpenChange(true)}>
          <span className={styles.settingsLabel}>设置</span>
        </Button>
        <div className={styles.compact}>
          <Dropdown trigger={["click"]} menu={{
            items: links.map(({ target, label }) => ({ key: target, label })),
            selectedKeys: links.filter((item) => item.id === active).map((item) => item.target),
            onClick: ({ key }) => void navigate(key),
          }}>
            <Button type="text" aria-label="全局导航" icon={<Menu size={19} />} />
          </Dropdown>
        </div>
      </div>
      <SettingsDrawer open={settingsOpen} onClose={() => onSettingsOpenChange(false)} />
    </header>
  );
}

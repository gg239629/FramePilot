import { App as AntdApp, ConfigProvider } from "antd";
import zhCN from "antd/locale/zh_CN";
import { createContext, useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { themes, type ColorMode } from "./antdTheme";

const storageKey = "framepilot.theme";

export const ThemeContext = createContext<{ mode: ColorMode; selectMode: (mode: ColorMode) => void }>({
  mode: "dark",
  selectMode: () => undefined,
});

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<ColorMode>(() =>
    document.documentElement.dataset.theme === "light" ? "light" : "dark",
  );

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = mode;
  }, [mode]);

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key !== storageKey) return;
      if (event.newValue === "light" || event.newValue === "dark") setMode(event.newValue);
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  function selectMode(next: ColorMode) {
    setMode(next);
    try {
      localStorage.setItem(storageKey, next);
    } catch {
      // 浏览器禁用存储时，本次会话仍可切换主题。
    }
  }

  return (
    <ThemeContext.Provider value={{ mode, selectMode }}>
      <ConfigProvider theme={themes[mode]} locale={zhCN} button={{ autoInsertSpace: false }}>
        <AntdApp>{children}</AntdApp>
      </ConfigProvider>
    </ThemeContext.Provider>
  );
}

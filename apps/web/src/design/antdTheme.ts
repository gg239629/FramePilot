import { theme, type ThemeConfig } from "antd";

/** AntD 会在 JS 中计算派生色，种子色需要字面量。主题测试校验它们与 tokens.css 一致。 */
const palettes = {
  dark: {
    accent: "#86acff",
    accentHover: "#abc6ff",
    accentActive: "#739dff",
    accentSubtle: "rgba(134, 172, 255, 0.13)",
    accentSubtleHover: "rgba(134, 172, 255, 0.2)",
    accentLine: "rgba(134, 172, 255, 0.48)",
    success: "#63d5af",
    warning: "#ffbc70",
    danger: "#ff898c",
    bgBase: "#0e1420",
    bgContainer: "#161e2d",
    textBase: "#f2f6ff",
    line: "rgba(189, 207, 244, 0.13)",
    onAccent: "#0e1420",
  },
  light: {
    accent: "#285be4",
    accentHover: "#194bcc",
    accentActive: "#153da7",
    accentSubtle: "rgba(40, 91, 228, 0.08)",
    accentSubtleHover: "rgba(40, 91, 228, 0.14)",
    accentLine: "rgba(40, 91, 228, 0.38)",
    success: "#067756",
    warning: "#a45607",
    danger: "#c52e42",
    bgBase: "#f5f7fb",
    bgContainer: "#ffffff",
    textBase: "#15213b",
    line: "rgba(29, 54, 98, 0.11)",
    onAccent: "#ffffff",
  },
} as const;

export type ColorMode = keyof typeof palettes;

function createTheme(mode: ColorMode): ThemeConfig {
  const brand = palettes[mode];
  const brandPins = {
    colorPrimary: brand.accent,
    colorPrimaryHover: brand.accentHover,
    colorPrimaryActive: brand.accentActive,
    colorPrimaryBg: brand.accentSubtle,
    colorPrimaryBgHover: brand.accentSubtleHover,
    colorPrimaryBorder: brand.accentLine,
    colorPrimaryBorderHover: brand.accent,
    colorPrimaryText: brand.accent,
    colorPrimaryTextHover: brand.accentHover,
    colorPrimaryTextActive: brand.accentActive,
    colorSuccess: brand.success,
    colorWarning: brand.warning,
    colorError: brand.danger,
    colorInfo: brand.accent,
    colorLink: brand.accent,
    colorLinkHover: brand.accentHover,
    colorLinkActive: brand.accentActive,
  } as const;

  type MappingAlgorithm = typeof theme.darkAlgorithm;

  const pinBrand: MappingAlgorithm = (_seed, mapToken) => ({
    ...(mapToken ?? ({} as ReturnType<MappingAlgorithm>)),
    ...brandPins,
  });

  return {
    algorithm: [mode === "dark" ? theme.darkAlgorithm : theme.defaultAlgorithm, pinBrand],
    token: {
      colorPrimary: brand.accent,
      colorSuccess: brand.success,
      colorWarning: brand.warning,
      colorError: brand.danger,
      colorInfo: brand.accent,
      colorLink: brand.accent,
      colorBgBase: brand.bgBase,
      colorTextBase: brand.textBase,
      colorBgContainer: brand.bgContainer,
      colorBorderSecondary: brand.line,
      colorBgElevated: brand.bgContainer,
      colorBgLayout: "var(--bg-0)",
      colorBgSpotlight: "#1e293b",
      colorBorder: "var(--line-2)",
      colorText: "var(--text-1)",
      colorTextSecondary: "var(--text-2)",
      colorTextTertiary: "var(--text-3)",
      colorFillAlter: "var(--bg-2)",
      fontSize: 13,
      borderRadius: 8,
      fontFamily: "var(--font-body)",
      fontFamilyCode: "'JetBrains Mono', ui-monospace, Consolas, monospace",
    },
    components: {
      Button: {
        primaryShadow: "none",
        primaryColor: brand.onAccent,
        dangerColor: "#ffffff",
        textHoverBg: "var(--bg-3)",
      },
      Modal: { contentBg: "var(--bg-1)" },
      Drawer: { colorBgElevated: "var(--bg-1)" },
      Menu: {
        dangerItemColor: "var(--danger)",
        dangerItemHoverColor: "var(--danger)",
        dangerItemSelectedColor: "var(--danger)",
        dangerItemActiveBg: "color-mix(in srgb, var(--danger) 18%, var(--bg-2))",
        dangerItemSelectedBg: "color-mix(in srgb, var(--danger) 18%, var(--bg-2))",
      },
      Upload: { colorFillAlter: "var(--bg-2)" },
      Tabs: { itemSelectedColor: "var(--accent)" },
      Progress: { defaultColor: "var(--accent)", remainingColor: "var(--bg-3)" },
      Slider: {
        railBg: "var(--line-2)",
        railHoverBg: "var(--line-2)",
        trackBg: "var(--accent)",
        trackHoverBg: "var(--accent-hover)",
        handleColor: "var(--accent)",
        handleActiveColor: "var(--accent-hover)",
        handleActiveOutlineColor: "var(--accent-subtle)",
        handleColorDisabled: "var(--text-3)",
        trackBgDisabled: "var(--line-2)",
      },
    },
  };
}

export const antdTheme = createTheme("dark");
export const themes = { dark: antdTheme, light: createTheme("light") };

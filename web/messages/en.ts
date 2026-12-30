/**
 * Every piece of text the website shows, in English. messages/zh-CN.ts holds the same keys in
 * Simplified Chinese. Add new text here first, then translate it there.
 *
 * {name} placeholders are filled in by t(). Keep them unchanged in every language.
 */
export const en = {
  lang: {
    switchLabel: "Language",
    en: "English",
    zh: "中文",
    toEn: "Switch to English",
    toZh: "切换到中文",
  },
} as const;

type Widen<T> = T extends string ? string : { [K in keyof T]: Widen<T[K]> };
export type Messages = Widen<typeof en>;

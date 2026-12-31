import { translated } from "@/lib/i18n/translated";
import { zhApp } from "./app";
import { zhMessages } from "./messages";

/** The text of the interactive pages. The browser asks for this file only on /zh. */
export const chinese = translated("zh-CN", { ...zhApp, ...zhMessages });

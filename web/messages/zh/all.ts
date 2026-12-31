import { zhApp } from "./app";
import { zhMessages } from "./messages";
import { zhPages } from "./pages";

/** For the server only: the interactive pages, plus the long pages that never need their text in the browser. */
export const zhAll = { ...zhPages, ...zhApp, ...zhMessages };

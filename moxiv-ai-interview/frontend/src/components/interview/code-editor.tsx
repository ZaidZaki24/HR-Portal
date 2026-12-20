"use client";
/**
 * The code exercise's editor: CodeMirror with syntax colours, line numbers and
 * bracket matching. Loaded only when a code exercise appears (see
 * interactive-task.tsx), so the rest of the interview doesn't carry it.
 */
import CodeMirror from "@uiw/react-codemirror";
import { javascript } from "@codemirror/lang-javascript";
import { python } from "@codemirror/lang-python";
import { sql } from "@codemirror/lang-sql";
import { tokyoNight } from "@uiw/codemirror-theme-tokyo-night";

function language(lang: string) {
  const l = (lang || "").toLowerCase();
  if (l.includes("py")) return [python()];
  if (l.includes("sql")) return [sql()];
  if (l.includes("ts")) return [javascript({ typescript: true })];
  if (l.includes("js") || l.includes("javascript") || l.includes("node")) return [javascript()];
  return [];
}

export default function CodeEditor({ value, lang, onChange }: {
  value: string;
  lang: string;
  onChange: (value: string) => void;
}) {
  return (
    <CodeMirror
      value={value}
      theme={tokyoNight}
      extensions={language(lang)}
      onChange={onChange}
      height="100%"
      basicSetup={{ lineNumbers: true, foldGutter: false, highlightActiveLine: true,
                    autocompletion: false, searchKeymap: false }}
      className="h-full text-[13px]"
    />
  );
}

export type Child = Node | string | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, unknown> = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v as EventListener);
    else if (v === true) el.setAttribute(k, "");
    else if (v !== false && v != null) el.setAttribute(k, String(v));
  }
  for (const c of kids) if (c) el.append(c);
  return el;
}
export const link = (href: string, text: string) => h("a", { href, target: "_blank", rel: "noreferrer" }, text);
export const sectionHeading = (number: string, label: string, title: string, copy?: string) =>
  h("div", { class: "section-heading" },
    h("div", { class: "eyebrow" }, h("span", {}, number), label),
    h("h2", {}, title), copy ? h("p", { class: "sub" }, copy) : null);

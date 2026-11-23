import { h } from "./dom";
import "./coupling-story.css";

const chapters = [
  { id: "daily-key", tab: "Routine", label: "Everyday spending", title: ["Pay the bills.", "Limit the key."],
    copy: "Give your treasury’s everyday key enough QOR for routine payments. Anything above its allowance needs a signature from the separately enrolled post-quantum key.",
    result: "A 0.5 QOR bill fits a fresh 1 QOR allowance.", cta: "What if the key is copied?", href: "#copied-key" },
  { id: "copied-key", tab: "Silent theft", label: "Silent key theft", title: ["A copied key", "looks the same."],
    copy: "Someone else can sign the same bill with a stolen key. The vault cannot tell who signed. There is no alert, and the allowance renews each fixed window until you intervene.",
    result: "The same 0.5 QOR bill still fits the cap.", cta: "What actually trips it?", href: "#proven-break" },
  { id: "proven-break", tab: "Proof", label: "Accepted break proof", title: ["Proof stops", "the everyday key."],
    copy: "When the registry accepts public proof that its secp256k1 canary was broken, the ordinary key’s allowance becomes zero. Earlier payments stand. The enrolled ML-DSA-87 key can still authorize a transfer.",
    result: "The ordinary bill is refused. A valid post-quantum payment can pass.", cta: "Try both signing paths", href: "#loss" },
] as const;

const frame = (name: "closed" | "open") => `./coupling-${name}.webp`;
const clamp = (n: number, max = 1) => Math.min(max, Math.max(0, n));

export function couplingStory() {
  const poster = h("img", { src: frame("closed"), width: 1080, height: 740, alt: "", fetchpriority: "high" });
  const film = h("video", { muted: true, playsinline: true, preload: "none", "aria-hidden": true, tabindex: "-1" });
  const cap = h("strong", {}, "Capped");
  const position = h("span", { class: "plate-position" }, "01 / 03");
  const marker = h("i");
  const links = chapters.map((c, i) => h("a", { href: `#${c.id}`, "aria-current": i === 0 ? "step" : undefined },
    h("small", {}, `0${i+1}`), c.tab));
  const plate = h("figure", { class: "coupling-plate" },
    h("div", { class: "coupling-picture" },
      h("div", { class: "plate-heading" }, h("span", {}, "Fig. A", h("b", {}, "Safety coupling")), position),
      h("div", { class: "coupling-media", "aria-hidden": true }, poster, film),
      h("div", { class: "plate-ruler", "aria-hidden": true }, marker)),
    h("figcaption", {},
      h("div", { class: "path-label" }, h("i", { "aria-hidden": true }), h("span", {}, "Steel / Ordinary key"), cap),
      h("div", { class: "path-label" }, h("i", { "aria-hidden": true }), h("span", {}, "Core / ML-DSA-87"), h("strong", {}, "Available"))),
    h("nav", { class: "plate-steps", "aria-label": "Illustrated story chapters" }, ...links));
  const pages = chapters.map((c,i) => h("article", { id: c.id, class: "coupling-chapter", tabindex: "-1" },
    h("div", { class: "chapter-body" },
      h("p", { class: "chapter-label" }, h("span", {}, `0${i+1}`), c.label),
      h(i === 0 ? "h1" : "h2", {}, c.title[0], h("br"), h("em", {}, c.title[1])),
      h("p", { class: "chapter-copy" }, c.copy),
      h("p", { class: "chapter-verdict" }, c.result),
      h("div", { class: "chapter-actions" }, h("a", { class: "button-link", href: c.href }, c.cta, h("span", { "aria-hidden": true }, "↓")),
        i === 0 ? h("a", { class: "text-link", href: "#two-receipts" }, "See receipts ↗") : null))));
  const story = h("div", { class: "coupling-story" },
    h("div", { class: "story-imprint" },
      h("span", {}, "Tripwire", h("i", {}, " / "), "Mechanism studies"),
      h("span", {}, "Illustrated scenario · Testnet")),
    h("div", { class: "story-body" }, plate, h("div", { class: "coupling-pages" }, ...pages)));
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const narrow = matchMedia("(max-width: 800px)");
  let active = -1, targetFrame = 0, visible = false, pending = 0;
  let failed = false;

  function seek() {
    if (reduced.matches || !visible || failed || !film.duration || film.seeking) return;
    if (Math.abs(film.currentTime - targetFrame) > .018) {
      film.currentTime = targetFrame;
    } else if (film.readyState >= 2) {
      film.classList.add("has-frame");
    }
  }
  function render() {
    pending = 0;
    if (!visible) return;
    const sticky = getComputedStyle(plate).position === "sticky";
    const plateHeight = sticky && narrow.matches ? plate.offsetHeight : 0;
    const sight = plateHeight + (window.innerHeight - plateHeight) * .48;
    const centers = pages.map(el => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; });
    const page = sight < centers[1] ? clamp((sight-centers[0])/(centers[1]-centers[0])) :
      1 + clamp((sight-centers[1])/(centers[2]-centers[1]));
    const index = Math.round(page);
    if (index !== active) {
      active = index;
      position.textContent = `0${index+1} / 03`;
      cap.textContent = index === 2 ? "Frozen" : "Capped";
      poster.src = frame(index === 2 ? "open" : "closed");
      links.forEach((el,i) => i===index ? el.setAttribute("aria-current","step") : el.removeAttribute("aria-current"));
    }
    const progress = page < 1.5 ? page * .4 : .6 + (page - 1.5) * .8;
    marker.style.left = `${(reduced.matches ? index/2 : page/2)*100}%`;
    // Forty-nine 24 fps poses; the outer path stays joined throughout silent theft.
    targetFrame = Math.round(progress * 48) / 24;
    if (!reduced.matches && !failed && !film.hasAttribute("src") && film.canPlayType("video/mp4")) {
      film.src = "./coupling-turn.mp4"; film.preload = "auto";
    }
    seek();
  }
  function schedule() { if (visible && !pending) pending = requestAnimationFrame(render); }
  function resetMedia() {
    film.classList.remove("has-frame");
    if (reduced.matches && film.hasAttribute("src")) { film.removeAttribute("src"); film.load(); }
    schedule();
  }
  // Keep explicit chapter navigation aligned with the illustration on small screens.
  story.addEventListener("click", e => {
    if (!(e instanceof MouseEvent) || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.button !== 0) return;
    const link = (e.target as Element).closest("a");
    const page = pages.find(p => link?.hash === `#${p.id}`);
    if (!page || !link) return;
    e.preventDefault();
    const stickyHeight = narrow.matches && getComputedStyle(plate).position === "sticky" ? plate.offsetHeight : 0;
    const r = page.getBoundingClientRect();
    const free = window.innerHeight-stickyHeight;
    const offset = Math.max(stickyHeight, stickyHeight + .48*free - r.height/2);
    page.focus({ preventScroll: true });
    window.scrollBy({ top: r.top - offset, behavior: reduced.matches ? "instant" : "smooth" });
  });
  film.addEventListener("loadeddata", seek);
  story.addEventListener("focusin", e => {
    const target = e.target;
    if (!narrow.matches || !(target instanceof HTMLAnchorElement) || !target.closest(".coupling-chapter")) return;
    requestAnimationFrame(() => {
      if (document.activeElement !== target || !target.matches(":focus-visible")) return;
      const r = target.getBoundingClientRect();
      const top = plate.offsetHeight + 8;
      const delta = r.top < top ? r.top - top : Math.max(0, r.bottom - window.innerHeight + 8);
      if (delta) window.scrollBy({ top: delta, behavior: "instant" });
    });
  });
  film.addEventListener("seeked", seek);
  film.addEventListener("error", () => { if (film.hasAttribute("src")) { failed = true; film.classList.remove("has-frame"); } });
  reduced.addEventListener("change", resetMedia);
  new ResizeObserver(schedule).observe(plate);
  new IntersectionObserver(entries => { visible = entries[0].isIntersecting; schedule(); }).observe(story);
  window.addEventListener("scroll", schedule, { passive: true });
  window.addEventListener("resize", schedule);
  return story;
}

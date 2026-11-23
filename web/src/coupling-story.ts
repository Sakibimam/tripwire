import { h } from "./dom";
import "./coupling-story.css";

const chapters = [
  { id: "daily-key", tab: "Usual payment", title: "Set a spending limit on your treasury key",
    copy: "Choose how much your everyday key can spend each period. Larger payments need a second, post-quantum key.",
    cta: "Try a payment", href: "#loss" },
  { id: "copied-key", tab: "Copied key", title: "A copied key gets the same allowance",
    copy: "The vault sees a valid signature, not a theft. With a fresh 1 QOR allowance, a copied key can spend 1 QOR too. There’s no alert.",
    example: "The thief can spend another allowance each period until you intervene.",
    cta: "When does spending stop?", href: "#proven-break" },
  { id: "proven-break", tab: "Accepted proof", title: "Public proof stops the everyday key",
    copy: "If the registry accepts proof that its secp256k1 canary was broken, the everyday key can spend nothing from that block onward. Past payments aren’t reversed.",
    example: "The enrolled post-quantum key (ML-DSA-87) can still authorize a payment.",
    cta: "See the testnet receipts", href: "#two-receipts" },
] as const;

const frame = (name: "closed" | "open") => `./coupling-${name}.webp`;
const clamp = (n: number, max = 1) => Math.min(max, Math.max(0, n));

export function couplingStory() {
  const poster = h("img", { src: frame("closed"), width: 1080, height: 740, alt: "", fetchpriority: "high" });
  const film = h("video", { muted: true, playsinline: true, preload: "none", "aria-hidden": true, tabindex: "-1" });
  const cap = h("b", {}, "1 QOR");
  const links = chapters.map((c, i) => h("a", { href: `#${c.id}`, "aria-current": i === 0 ? "step" : undefined }, c.tab));
  const plate = h("figure", { class: "coupling-plate" },
    h("div", { class: "coupling-media", "aria-hidden": true }, poster, film),
    h("figcaption", {}, h("span", {}, "Everyday key · example daily limit"), cap),
    h("nav", { class: "plate-steps", "aria-label": "Spending scenarios" }, ...links));
  const pages = chapters.map((c,i) => h("article", { id: c.id, class: "coupling-chapter", tabindex: "-1" },
    h("div", { class: "chapter-body" },
      h(i === 0 ? "h1" : "h2", {}, c.title),
      h("p", { class: "chapter-copy" }, c.copy),
      "example" in c ? h("p", { class: "chapter-copy" }, c.example) : null,
      h("div", { class: "chapter-actions" }, h("a", { class: i ? "text-link" : "button-link", href: c.href }, c.cta),
        i === 0 ? h("a", { class: "text-link", href: "#two-receipts" }, "View receipts") : null))));
  const story = h("div", { class: "coupling-story" }, pages[0], h("div", { class: "coupling-rail" }, plate), pages[1], pages[2]);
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
    const opening = narrow.matches && pages[0].getBoundingClientRect().bottom > 0;
    const index = opening ? 0 : Math.round(page);
    if (index !== active) {
      active = index;
      cap.textContent = index === 2 ? "0 QOR" : "1 QOR";
      poster.src = frame(index === 2 ? "open" : "closed");
      links.forEach((el,i) => i===index ? el.setAttribute("aria-current","step") : el.removeAttribute("aria-current"));
    }
    const progress = opening ? 0 : page < 1.5 ? page * .4 : .6 + (page - 1.5) * .8;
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
    const stickyHeight = page !== pages[0] && narrow.matches && getComputedStyle(plate).position === "sticky" ? plate.offsetHeight : 0;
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
      const top = target.closest("#daily-key") ? 8 : plate.offsetHeight + 8;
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

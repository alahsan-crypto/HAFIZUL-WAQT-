// Scroll reveal for every portal page (replaces AOS).
// Sections fade in and rise 24px once, when they first enter the screen, using IntersectionObserver:
// 0.6 s ease-out, 70 ms stagger between items that appear together. Users who ask the system for reduced
// motion see everything at once, without movement. Content rendered later (after data loads) is picked up by a
// MutationObserver. Opt out with data-no-reveal on an element or any ancestor; opt in anything with data-reveal.
import { useEffect } from "react";

const TARGETS = [
  "[data-reveal]", "[data-aos]", "main section", "main article", "main h1", "main h2", "main form",
  "main table", "main .grid > *", "main .card", "main .rounded-xl", "main .rounded-2xl",
].join(",");
const STAGGER_MS = 70;
const MAX_STAGGER = 6;
const DONE = "data-revealed";

function reducedMotion() {
  try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; }
}

function eligible(el) {
  if (el.hasAttribute(DONE) || el.closest("[data-no-reveal]")) return false;
  if (el.closest(".fixed, [role=dialog], dialog")) return false;
  return true;
}

export function startScrollReveal(root = document) {
  if (typeof window === "undefined" || !("IntersectionObserver" in window) || reducedMotion()) return () => {};
  const io = new IntersectionObserver((entries) => {
    const shown = entries.filter((e) => e.isIntersecting)
      .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top || a.boundingClientRect.left - b.boundingClientRect.left);
    shown.forEach((e, i) => {
      const el = e.target;
      io.unobserve(el);
      el.style.setProperty("--reveal-delay", `${Math.min(i, MAX_STAGGER) * STAGGER_MS}ms`);
      el.classList.add("reveal-in");
      const clean = () => {
        el.classList.remove("reveal-init", "reveal-in");
        el.style.removeProperty("--reveal-delay");
        el.removeEventListener("transitionend", clean);
      };
      el.addEventListener("transitionend", clean);
      setTimeout(clean, 1400); // in case transitionend never fires
    });
  }, { threshold: 0.08, rootMargin: "0px 0px -24px 0px" });

  const scan = (node) => {
    if (!(node instanceof Element)) return;
    const list = node.matches?.(TARGETS) ? [node, ...node.querySelectorAll(TARGETS)] : [...node.querySelectorAll(TARGETS)];
    for (const el of list) {
      if (!eligible(el)) continue;
      el.setAttribute(DONE, "");
      el.classList.add("reveal-init");
      io.observe(el);
    }
  };
  const main = root.querySelector?.("main") || root;
  scan(main);
  const mo = new MutationObserver((muts) => muts.forEach((m) => m.addedNodes.forEach(scan)));
  mo.observe(main, { childList: true, subtree: true });
  return () => { io.disconnect(); mo.disconnect(); };
}

/** Restarts the reveal for each page (pathname) unless `off` (e.g. the full-screen Messenger). */
export function useScrollReveal(pathname, off = false) {
  useEffect(() => {
    if (off) return undefined;
    let stop = () => {};
    const id = requestAnimationFrame(() => { stop = startScrollReveal(document); });
    return () => { cancelAnimationFrame(id); stop(); };
  }, [pathname, off]);
}

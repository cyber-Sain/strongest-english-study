// This script reports layout only. AppKit receives the original mouse-down
// synchronously, without a round trip to the web process while dragging.
(() => {
  if (location.origin !== new URL("__STUDY_HOME__").origin) return;
  const channel = window.webkit?.messageHandlers?.sainTitleLayout;
  if (!channel) return;
  let pending = false, previous = "", row, nav, tools;
  const rect = node => {
    if (!node) return [0, 0, 0, 0];
    const r = node.getBoundingClientRect();
    return [r.left, r.top, r.right, r.bottom];
  };
  const schedule = () => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(report);
  };
  const sizes = new ResizeObserver(schedule);
  function report() {
    pending = false;
    const next = document.querySelector(".web-title-row");
    const n = next?.querySelector("nav");
    const t = next?.querySelector(".web-tools");
    if (next !== row || n !== nav || t !== tools) {
      sizes.disconnect();
      row = next; nav = n; tools = t;
      for (const node of [row, nav, tools, row?.querySelector(".web-brand")]) {
        if (node) sizes.observe(node);
      }
    }
    const blocked = document.querySelector("dialog[open], [aria-modal=true]");
    // The sign-in and account screens have a clear strip above the form.
    const h = blocked ? 0 : row ? Math.min(56, row.getBoundingClientRect().bottom) : 40;
    const data = [innerWidth, Math.max(0, h), ...rect(nav), ...rect(tools)];
    const key = data.join(",");
    if (key !== previous) {
      channel.postMessage(data);
      previous = key;
    }
  }
  new MutationObserver(schedule).observe(document.documentElement, {
    subtree: true, childList: true, attributes: true, attributeFilter: ["open", "aria-modal"]
  });
  window.addEventListener("resize", schedule);
  window.addEventListener("pageshow", schedule);
  report();
})();

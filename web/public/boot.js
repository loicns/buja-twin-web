// Apply explicit intro and embed links before first paint.
(function () {
  var q = new URLSearchParams(location.search), root = document.documentElement;
  if (q.has("embed")) { root.classList.add("embed"); return; }
  if (q.get("intro") === "1") root.classList.add("with-intro");
})();

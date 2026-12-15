// Runs before first paint (classic script, no flash): dark is the default, a saved choice wins.
(function () {
  var t = "dark";
  try { var s = localStorage.getItem("robopy.theme"); if (s === "light" || s === "dark") t = s; } catch (e) {}
  document.documentElement.dataset.theme = t;
  var m = document.querySelector('meta[name="theme-color"]');
  if (m) m.setAttribute("content", t === "dark" ? "#0E0E1F" : "#FFF8EC");
})();

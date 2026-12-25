// In-memory webpack transform for @react-three/drei/web/Html.js:
// Defers ReactDOM root.unmount() out of React Three Fiber's nested reconciler commit so
// React 19 never throws NotFoundError: removeChild when transitioning away from a Canvas.
module.exports = function dreiReact19HtmlLoader(source) {
  if (source.includes("__dreiPendingUnmount")) return source;

  const oldCreate = "const currentRoot = root.current = ReactDOM.createRoot(el);";
  const newCreate = [
    "if (el.__dreiPendingUnmount) {",
    "        clearTimeout(el.__dreiPendingUnmount);",
    "        el.__dreiPendingUnmount = undefined;",
    "      }",
    "      const currentRoot = root.current = el.__dreiRoot || (el.__dreiRoot = ReactDOM.createRoot(el));",
  ].join("\n");

  const oldCleanup = [
    "if (target) target.removeChild(el);",
    "        currentRoot.unmount();",
  ].join("\n");
  const newCleanup = [
    "if (target && el.parentNode === target) target.removeChild(el);",
    "        el.__dreiPendingUnmount = setTimeout(() => {",
    "          el.__dreiPendingUnmount = undefined;",
    "          if (el.__dreiRoot === currentRoot) el.__dreiRoot = undefined;",
    "          currentRoot.unmount();",
    "        }, 0);",
  ].join("\n");

  if (!source.includes(oldCreate) || !source.includes(oldCleanup)) return source;
  return source.replace(oldCreate, newCreate).replace(oldCleanup, newCleanup);
};

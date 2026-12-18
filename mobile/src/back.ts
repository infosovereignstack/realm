/** Screens drawn over others (a thread, a profile) take Android's back first. */
const stack: (() => void)[] = [];

/** While mounted: back calls [fn]. Returns the undo. */
export function onBack(fn: () => void) {
  stack.push(fn);
  return () => {
    const i = stack.lastIndexOf(fn);
    if (i >= 0) stack.splice(i, 1);
  };
}

/** Back, for the innermost overlay; false if there's none. */
export function backOverlay() {
  const fn = stack[stack.length - 1];
  if (!fn) return false;
  fn();
  return true;
}

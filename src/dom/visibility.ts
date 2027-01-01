// Cached KICK pages have an inline display override. Avoid a layout read
// and ignore unrelated properties like --chatroom-timestamps-display.
export function isHiddenByAncestor(element: HTMLElement) {
  for (
    let node: HTMLElement | null = element;
    node;
    node = node.parentElement
  ) {
    if (node.hidden || node.style.display === 'none') return true
  }
  return false
}

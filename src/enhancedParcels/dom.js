export function isInteractiveTarget(target) {
  return !!target.closest(
    'button, a, input, textarea, select, label, [role="button"], [role="link"], [contenteditable="true"]',
  );
}

export function normalizeText(text) {
  return text.replace(/\s+/g, ' ').trim();
}

export function findByClasses(tag, parts, root = document) {
  return root?.querySelector(classSelector(parts, tag)) ?? null;
}

export function findAllByClasses(root, parts, tag = '*') {
  if (!root) return [];
  return [...root.querySelectorAll(classSelector(parts, tag))];
}

function classSelector(parts, tag) {
  return tag + parts.map((part) => `[class*="${part}"]`).join('');
}

export function findAllByText(root, pattern) {
  if (!root) return [];

  return [...root.querySelectorAll('*')].filter((element) =>
    pattern.test(element.textContent || ''),
  );
}

export function add(element, name) {
  element?.classList.toggle(`inex-enhanced-parcels__${name}`, true);
  return element;
}

export function setTextContent(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

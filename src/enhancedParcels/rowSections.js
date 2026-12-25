import {
  CONTENTS_CLASS,
  ROW_SELECTOR,
  SECTION_CLASS,
  SECTION_COLLAPSED_CLASS,
} from './constants.js';
import { setTextContent } from './dom.js';

const collapsedSections = new Set();

export function renderRowSections(rows, scheduleEnhance, scanRows) {
  const panel =
    rows[0]?.row.closest('.inex-enhanced-parcels__panel') ||
    document.querySelector('.inex-enhanced-parcels__panel');
  if (!panel) return;

  const arrived = [];
  const active = [];
  for (const item of rows) {
    const { row } = item;
    if (scanRows && panel.contains(row)) flattenRowAncestors(row, panel);
    if (item.arrived) arrived.push(item);
    else active.push(item);
  }

  active.sort((a, b) => b.eventCount - a.eventCount || a.eta - b.eta);
  const sections = [
    { type: 'arrived', label: 'Arrived', rows: arrived },
    { type: 'active', label: 'In progress', rows: active },
  ].filter((section) => section.rows.length);
  removeUnusedSectionDividers(
    panel,
    sections.map((section) => section.type),
  );

  let order = 10;
  let dividerAnchor = panel.querySelector(':scope > .inex-enhanced-parcels__panel-header');
  for (const section of sections) {
    const collapsed = collapsedSections.has(section.type);
    const divider = getSectionDivider(
      panel,
      section.type,
      section.label,
      section.rows.length,
      collapsed,
      scheduleEnhance,
    );

    placeSectionDivider(panel, divider, dividerAnchor);
    dividerAnchor = divider;
    setOrder(divider, order++);
    for (const { row } of section.rows) {
      const moved = setOrder(row, order++);
      if (scanRows || moved || row.classList.contains(SECTION_COLLAPSED_CLASS) !== collapsed) {
        row.classList.toggle(SECTION_COLLAPSED_CLASS, collapsed);
        orderRowDetails(row, order, collapsed);
      }
      order++;
    }
  }
}

function setOrder(element, order) {
  const value = String(order);
  if (element.style.order === value) return false;
  element.style.order = value;
  return true;
}

function placeSectionDivider(parent, divider, anchor) {
  const nextSibling = anchor ? anchor.nextSibling : parent.firstChild;
  if (nextSibling !== divider) parent.insertBefore(divider, nextSibling);
}

function flattenRowAncestors(row, root) {
  let element = row.parentElement;

  while (element && element !== root) {
    element.classList.toggle(CONTENTS_CLASS, true);
    element = element.parentElement;
  }
}

function orderRowDetails(row, order, collapsed) {
  let element = row.nextElementSibling;

  while (element && !element.matches?.(ROW_SELECTOR)) {
    if (!element.classList.contains(SECTION_CLASS)) {
      setOrder(element, order);
      element.classList.toggle(SECTION_COLLAPSED_CLASS, collapsed);
    }
    element = element.nextElementSibling;
  }
}

function getSectionDivider(parent, type, label, count, collapsed, scheduleEnhance) {
  let divider = parent.querySelector(`:scope > .${SECTION_CLASS}[data-section="${type}"]`);

  if (!divider) {
    divider = document.createElement('div');
    divider.className = SECTION_CLASS;
    divider.dataset.section = type;
    divider.tabIndex = 0;
    divider.setAttribute('role', 'button');
    divider.addEventListener('click', () => toggleSection(type, scheduleEnhance));
    divider.addEventListener('keydown', (event) => {
      if (![' ', 'Enter'].includes(event.key)) return;

      event.preventDefault();
      toggleSection(type, scheduleEnhance);
    });
  }

  setTextContent(divider, `${label} · ${count}`);
  if (divider.ariaExpanded !== String(!collapsed)) divider.ariaExpanded = String(!collapsed);
  return divider;
}

function removeUnusedSectionDividers(parent, types) {
  for (const divider of document.querySelectorAll(`.${SECTION_CLASS}`)) {
    if (divider.parentElement !== parent || !types.includes(divider.dataset.section)) {
      divider.remove();
    }
  }
}

function toggleSection(type, scheduleEnhance) {
  if (collapsedSections.has(type)) {
    collapsedSections.delete(type);
  } else {
    collapsedSections.add(type);
  }

  scheduleEnhance();
}

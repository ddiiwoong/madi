// 메뉴 막대의 화면. 편집기는 그대로 두고 `#app` 맨 위에 한 줄을 얹는다(Windows판에서는 WPF 껍데기의 것이다).
//
// 누를 때 초점을 가져가지 않는다(`mousedown`을 막는다) — 글을 골라 둔 채 '굵게'를 눌러야 한다. 여는 순간의 설정 · 보기로
// 항목을 새로 만들므로 체크 표시를 따로 맞추지 않는다.

import type { EditorMessage } from "../../windows/editor/src/bridge.ts";
import { normalizeSettings } from "../../windows/editor/src/core/settings.ts";
import { menus, type Menu, type MenuEntry } from "./menu-model.ts";

export interface MenuBar {
  /** 편집기가 보낸 것 — 보기 · 설정을 기억하고, F10 · Alt면 연다. */
  observe(message: EditorMessage): void;
}

export function installMenuBar(initialSettings: unknown, run: (command: string, arg?: string) => void): MenuBar {
  let settings = normalizeSettings(initialSettings);
  const view = { source: false, outline: false };
  let bar: HTMLElement | null = null;
  let openId: Menu["id"] | null = null;

  const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = ""): HTMLElementTagNameMap[K] => {
    const node = document.createElement(tag);
    node.className = className;
    if (text) node.textContent = text;
    return node;
  };

  function close(): void {
    openId = null;
    bar?.querySelectorAll(".madi-dropdown").forEach((node) => node.remove());
    bar?.querySelectorAll(".madi-menu-title").forEach((node) => node.setAttribute("aria-expanded", "false"));
  }

  function choose(entry: Extract<MenuEntry, { kind: "item" }>): void {
    close();
    run(entry.command, entry.arg);
  }

  function list(entries: MenuEntry[]): HTMLElement {
    const box = element("div", "madi-dropdown");
    box.setAttribute("role", "menu");
    for (const entry of entries) {
      if (entry.kind === "separator") {
        box.append(element("div", "madi-separator"));
        continue;
      }
      const row = element("div", "madi-row");
      const button = element("button", "madi-entry");
      button.type = "button";
      const checkable = entry.kind === "item" && entry.checked !== undefined;
      button.setAttribute("role", checkable ? "menuitemcheckbox" : "menuitem");
      if (checkable) button.setAttribute("aria-checked", String(entry.kind === "item" && entry.checked === true));
      button.append(element("span", "madi-label", entry.label));
      row.append(button);

      if (entry.kind === "item") {
        if (entry.keys) button.append(element("span", "madi-keys", entry.keys));
        button.addEventListener("click", () => choose(entry));
        row.addEventListener("mouseenter", () => closeSubmenus(box));
      } else {
        button.setAttribute("aria-haspopup", "true");
        button.append(element("span", "madi-keys", "›"));
        const openSubmenu = (): HTMLElement => {
          closeSubmenus(box);
          const child = list(entry.items);
          child.classList.add("madi-submenu");
          row.append(child);
          // 아래로 넘치면 위로 당긴다.
          const overflow = child.getBoundingClientRect().bottom - window.innerHeight + 8;
          if (overflow > 0) child.style.top = `${-overflow}px`;
          return child;
        };
        row.addEventListener("mouseenter", openSubmenu);
        button.addEventListener("click", () => openSubmenu().querySelector<HTMLButtonElement>(".madi-entry")?.focus());
      }
      box.append(row);
    }
    return box;
  }

  function closeSubmenus(box: HTMLElement): void {
    box.querySelectorAll(":scope > .madi-row > .madi-submenu").forEach((node) => node.remove());
  }

  function open(id: Menu["id"], focus: boolean): void {
    const menu = menus(settings, view).find((candidate) => candidate.id === id);
    const title = bar?.querySelector<HTMLElement>(`[data-menu="${id}"]`);
    if (!menu || !title) return;
    close();
    openId = id;
    title.setAttribute("aria-expanded", "true");
    const box = list(menu.items);
    title.parentElement?.append(box);
    if (focus) box.querySelector<HTMLButtonElement>(".madi-entry")?.focus();
  }

  function keydown(event: KeyboardEvent): void {
    if (openId === null) return;
    const ids = menus(settings, view).map((menu) => menu.id);
    const current = document.activeElement as HTMLElement | null;
    const box = current?.closest<HTMLElement>(".madi-dropdown") ?? bar?.querySelector<HTMLElement>(".madi-dropdown");
    const entries = [...(box?.querySelectorAll<HTMLButtonElement>(":scope > .madi-row > .madi-entry") ?? [])];
    const index = entries.indexOf(current as HTMLButtonElement);
    const move = (step: number): void => {
      const next = index < 0 ? (step > 0 ? 0 : entries.length - 1) : (index + step + entries.length) % entries.length;
      entries[next]?.focus();
    };
    const switchMenu = (step: number): void => {
      open(ids[(ids.indexOf(openId!) + step + ids.length) % ids.length]!, true);
    };

    if (event.key === "Escape") close();
    else if (event.key === "ArrowDown") move(1);
    else if (event.key === "ArrowUp") move(-1);
    else if (event.key === "ArrowRight") {
      if (current?.getAttribute("aria-haspopup") === "true") current.click();
      else switchMenu(1);
    } else if (event.key === "ArrowLeft") {
      if (box?.classList.contains("madi-submenu")) {
        const parent = box.parentElement?.querySelector<HTMLButtonElement>(":scope > .madi-entry");
        box.remove();
        parent?.focus();
      } else switchMenu(-1);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }

  function build(): void {
    const app = document.getElementById("app");
    if (!app) return;
    bar = element("div", "");
    bar.id = "menubar";
    bar.setAttribute("role", "menubar");
    bar.addEventListener("mousedown", (event) => event.preventDefault());
    for (const menu of menus(settings, view)) {
      const group = element("div", "madi-menu");
      const title = element("button", "madi-menu-title", menu.label);
      title.type = "button";
      title.dataset.menu = menu.id;
      title.setAttribute("aria-haspopup", "true");
      title.setAttribute("aria-expanded", "false");
      title.addEventListener("click", () => (openId === menu.id ? close() : open(menu.id, false)));
      title.addEventListener("mouseenter", () => {
        if (openId !== null && openId !== menu.id) open(menu.id, false);
      });
      group.append(title);
      bar.append(group);
    }
    app.prepend(bar);
    document.addEventListener("mousedown", (event) => {
      if (openId !== null && !bar?.contains(event.target as Node)) close();
    }, true);
    document.addEventListener("keydown", keydown, true);
    window.addEventListener("blur", close);
  }

  // 이 스크립트는 <head>에서 돈다 — 문서가 다 읽힌 뒤에 붙인다.
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", build, { once: true });
  else build();

  return {
    observe(message) {
      if (message.type === "state") {
        view.source = message.source;
        view.outline = message.outline;
      } else if (message.type === "settings") {
        settings = normalizeSettings(message.settings);
      } else if (message.type === "command" && message.name === "menu") {
        const wanted = menus(settings, view).find((menu) => menu.id === message.menu)?.id ?? "file";
        open(wanted, true);
      }
    },
  };
}

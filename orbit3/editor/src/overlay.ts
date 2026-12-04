export interface OverlayAction {
  readonly label: string;
  readonly invoke: () => void;
}

export interface OverlayContent {
  readonly message: string;
  readonly actions: readonly OverlayAction[];
  readonly dismiss?: () => void;
}

/** Shared nonmodal viewport overlay. Owns DOM, keyboard dismissal and cleanup,
 * not feature state. Show only on state changes; never call on render ticks.
 * No backdrop, focus trap or interception of canvas gestures outside the panel.
 */
export class OverlayHost {
  private readonly root = document.createElement("section");
  private readonly message = document.createElement("span");
  private readonly actions = document.createElement("div");
  private readonly lifetime = new AbortController();
  private dismiss: (() => void) | undefined;

  constructor(viewport: HTMLElement) {
    this.root.className = "viewport-overlay";
    this.root.setAttribute("role", "region");
    this.root.setAttribute("aria-label", "Active operation");
    this.message.setAttribute("role", "status");
    this.actions.className = "viewport-overlay-actions";
    this.root.append(this.message, this.actions);
    this.root.hidden = true;
    viewport.appendChild(this.root);
    document.addEventListener("keydown", event => {
      if (event.key !== "Escape" || this.root.hidden || !this.dismiss || event.defaultPrevented) return;
      event.preventDefault();
      this.dismiss();
    }, { signal: this.lifetime.signal });
  }

  show(content: OverlayContent): void {
    this.message.textContent = content.message;
    this.actions.replaceChildren(...content.actions.map(action => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = action.label;
      button.addEventListener("click", action.invoke);
      return button;
    }));
    this.dismiss = content.dismiss;
    this.root.hidden = false;
  }

  hide(): void {
    this.root.hidden = true;
    this.dismiss = undefined;
    this.actions.replaceChildren();
  }

  destroy(): void {
    this.lifetime.abort();
    this.hide();
    this.root.remove();
  }
}

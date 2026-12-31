// Popup layout and open/close lifecycle; guest entry is mounted separately.
export function mountWelcomePopup({ root, panel, dim, play, logo, closeButton, onOpen = () => {}, onClose = () => {}, isBlocked = () => false }) {
  let opened = false;
  const playWrap = play.closest('.play-wrap');
  function layout() {
    if (!opened) return;
    const gap = root.clientHeight < 500 ? 6 : 12;
    const top = logo.offsetTop + logo.offsetHeight + gap;
    const panelTop = panel.parentElement.getBoundingClientRect().top + top;
    const remaining = Math.max(1, root.getBoundingClientRect().bottom - panelTop - 12);
    panel.style.setProperty('--welcome-top', `${top}px`);
    panel.style.setProperty('--welcome-max-height', `${remaining}px`);
    panel.classList.toggle('is-compact', root.clientHeight < 500 || remaining < 285);
  }
  function open() {
    if (opened || play.disabled || isBlocked()) return;
    onOpen();
    opened = true;
    playWrap.hidden = true;
    panel.hidden = false;
    dim.hidden = false;
    play.setAttribute('aria-expanded', 'true');
    layout();
    closeButton.focus({ preventScroll: true });
  }
  function close() {
    if (!opened || isBlocked()) return;
    opened = false;
    panel.hidden = true;
    dim.hidden = true;
    playWrap.hidden = false;
    play.setAttribute('aria-expanded', 'false');
    onClose();
    play.focus({ preventScroll: true });
  }
  const observer = new ResizeObserver(layout);
  observer.observe(root); observer.observe(logo);
  closeButton.addEventListener('click', close);
  return { open, close, isOpen: () => opened };
}

export function openInlinePrompt(options: {
  title: string;
  initialValue?: string;
  placeholder?: string;
  confirmLabel?: string;
}): Promise<string | null> {
  const overlay = document.getElementById('promptOverlay')!;
  const titleEl = document.getElementById('promptTitle')!;
  const input = document.getElementById('promptInput') as HTMLInputElement;
  const btnCancel = document.getElementById('btnPromptCancel')!;
  const btnConfirm = document.getElementById('btnPromptConfirm')!;

  titleEl.textContent = options.title;
  input.value = options.initialValue ?? '';
  input.placeholder = options.placeholder ?? '';
  btnConfirm.textContent = options.confirmLabel ?? 'OK';
  overlay.classList.remove('hidden');

  return new Promise((resolve) => {
    const cleanup = (result: string | null) => {
      overlay.classList.add('hidden');
      btnCancel.removeEventListener('click', onCancel);
      btnConfirm.removeEventListener('click', onConfirm);
      input.removeEventListener('keydown', onKey);
      overlay.removeEventListener('click', onBackdrop);
      resolve(result);
    };

    const onCancel = () => cleanup(null);
    const onConfirm = () => {
      const val = input.value.trim();
      cleanup(val || null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        onConfirm();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
      }
    };
    const onBackdrop = (e: MouseEvent) => {
      if (e.target === overlay) onCancel();
    };

    btnCancel.addEventListener('click', onCancel);
    btnConfirm.addEventListener('click', onConfirm);
    input.addEventListener('keydown', onKey);
    overlay.addEventListener('click', onBackdrop);

    requestAnimationFrame(() => {
      input.focus();
      input.select();
    });
  });
}

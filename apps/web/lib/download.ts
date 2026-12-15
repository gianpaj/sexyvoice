export const downloadUrl = (
  url: string,
  anchorElement: HTMLAnchorElement,
  filename?: string,
): Promise<void> => {
  if (!url) {
    return Promise.reject(new Error('URL is required'));
  }

  const shouldRemoveAfterClick = !anchorElement.isConnected;

  anchorElement.href = url;
  anchorElement.download =
    filename ??
    (url.split('/').pop()?.split('?')[0] ||
      `generated_audio_${Date.now()}.mp3`);
  anchorElement.rel = 'noopener';
  anchorElement.style.display = 'none';

  if (shouldRemoveAfterClick) {
    document.body.appendChild(anchorElement);
  }

  try {
    anchorElement.click();
  } catch (error) {
    console.error('Failed to download file', error);
    return Promise.reject(error);
  } finally {
    if (shouldRemoveAfterClick) {
      document.body.removeChild(anchorElement);
    }
  }

  return Promise.resolve();
};

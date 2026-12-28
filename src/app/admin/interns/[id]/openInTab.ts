/**
 * Opens a private file in a new tab. The tab is opened at once and filled in
 * when the link arrives, because Safari blocks tabs opened after a wait.
 */
export async function openInTab(getUrl: () => Promise<string>): Promise<void> {
  const tab = window.open('', '_blank');
  if (tab) tab.opener = null;
  try {
    const url = await getUrl();
    if (tab) tab.location.href = url;
    else window.location.href = url;
  } catch (e) {
    tab?.close();
    throw e;
  }
}

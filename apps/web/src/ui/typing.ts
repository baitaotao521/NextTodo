/** What may be typed in: a plugin's frame too, what has the focus inside it can't be seen from here. */
const TYPED = "textarea, input:not([type=checkbox], [type=radio], [type=button], [type=submit], [type=range], [type=color], [type=file]), [contenteditable], iframe";

/** Whether what has the focus may be typed in: in a plugin's frame, it may be a button. */
export const typing = () => !!document.activeElement?.matches(TYPED);

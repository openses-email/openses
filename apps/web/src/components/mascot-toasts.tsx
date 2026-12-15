import { Mascot } from "@/components/mascot";

/** Toast icons: the mascot nods on success and looks sad on errors (sent, saved, failed sends...). */
export const TOAST_ICONS = {
  success: <Mascot state="approving" size={26} />,
  error: <Mascot state="failed" size={26} dot="red" />,
};

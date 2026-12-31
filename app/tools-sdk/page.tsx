import { redirect } from 'next/navigation';

// Old bookmarks land on the offline import controls. Opening the developer
// portal is an explicit action and never transfers a local manifest.
export default function ToolsSdkPage() {
  redirect('/workspace?view=modules&tab=installed');
}

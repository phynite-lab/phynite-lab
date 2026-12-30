import { notFound } from 'next/navigation';
import { localAppMode } from '@/lib/local-runtime';
import { ToolPreview } from './tool-preview';
import './tools-sdk.css';

export const metadata = { title: 'Tools SDK · Phynite Lab' };

export default function ToolsSdkPage() {
  if (!localAppMode()) notFound();
  return <ToolPreview />;
}

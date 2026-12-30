/** Real table cells follow the table's existing widths and mobile breakpoints. */
export function LoadingRows({ columns }: { columns: number }) {
  return Array.from({ length: 8 }, (_, row) => <tr className="workspace-loading-row" key={row} aria-hidden="true">
    {Array.from({ length: columns }, (_, cell) => <td key={cell}>{cell < columns - 1 && <span />}</td>)}
  </tr>);
}

/** Shared feedback is styled by the root layout, including before route CSS loads. */
export function WorkspaceLoading({ label, layout = 'panel', className = '' }: {
  label: string; layout?: 'access' | 'page' | 'panel' | 'list' | 'inline'; className?: string;
}) {
  const Element = layout === 'access' || layout === 'page' ? 'main' : layout === 'inline' ? 'span' : 'div';
  return <Element className={`workspace-feedback workspace-feedback--${layout} ${className}`} role="status" aria-live="polite" aria-label={label} aria-busy="true">
    {layout === 'access' && <span className="phynite-logo-mark" aria-hidden="true" />}
    {(layout === 'inline' || layout === 'panel') && <span className="workspace-feedback-label"><span className="workspace-feedback-spinner" aria-hidden="true" /><span>{label}</span></span>}
    {(layout === 'page' || layout === 'panel') && <div className="workspace-feedback-fields" aria-hidden="true"><i /><i /><i /></div>}
    {layout === 'list' && <div className="workspace-feedback-rows" aria-hidden="true">{[0, 1, 2, 3, 4].map(index => <div key={index}><i /><span /><span /></div>)}</div>}
  </Element>;
}

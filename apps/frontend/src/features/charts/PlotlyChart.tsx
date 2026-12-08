import Plotly from 'plotly.js-basic-dist-min';
import { useEffect, useRef } from 'react';
import type { Figure } from './series';

const CONFIG: Partial<Plotly.Config> = {
  responsive: true,
  displaylogo: false,
  modeBarButtonsToRemove: ['select2d', 'lasso2d', 'autoScale2d'],
};

/**
 * Thin wrapper over Plotly.react; the figure is rebuilt by the parent when inputs change.
 * `onRender` gets the chart element after every draw, including zooms and resizes.
 */
export function PlotlyChart({
  figure,
  label,
  onRender,
}: {
  figure: Figure;
  label: string;
  onRender?: (chart: HTMLDivElement) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const latest = useRef(onRender);
  latest.current = onRender;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    void Plotly.react(el, figure.data, figure.layout, CONFIG).then(() => {
      if (!latest.current) return;
      // Listen once per element; Plotly keeps listeners across reacts.
      if (!el.dataset.renderListener) {
        el.dataset.renderListener = 'true';
        (el as unknown as Plotly.PlotlyHTMLElement).on('plotly_afterplot', () =>
          latest.current?.(el),
        );
      }
      latest.current(el);
    });
  }, [figure]);

  useEffect(() => {
    const el = ref.current;
    return () => {
      if (el) Plotly.purge(el);
    };
  }, []);

  return <div ref={ref} role="img" aria-label={label} className="h-full w-full" />;
}

import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../../app';
import type { Figure } from '../charts/series';

const drawn: { figure?: Figure } = {};
vi.mock('../charts/PlotlyChart', () => ({
  PlotlyChart: ({ label, figure }: { label: string; figure: Figure }) => {
    drawn.figure = figure;
    return <div role="img" aria-label={label} />;
  },
}));

const missilesTab = () => screen.getByRole('tab', { name: /^Missiles/ });
const stats = () => screen.getByRole('complementary', { name: 'Missiles stats' });

/** Opens the Missiles view with the defender on the fixture F-14D's six-Phoenix load. */
async function openWithTomcat() {
  render(<App />);
  fireEvent.change(screen.getByLabelText('Defender aircraft', { selector: 'select' }), {
    target: { value: 'f-14d' },
  });
  fireEvent.change(screen.getByLabelText('Defender loadout'), { target: { value: 'phoenix' } });
  await userEvent.click(missilesTab());
  await userEvent.click(within(stats()).getByText('Defender'));
}

describe('Missiles view', () => {
  it('says so when the launching jet carries no missiles', async () => {
    render(<App />);
    expect(missilesTab()).toHaveTextContent('No missiles on this load');
    await userEvent.click(missilesTab());
    expect(screen.getByText(/carries no air-to-air missiles on this load/)).toBeInTheDocument();
    expect(screen.getByText(/fitted to the game’s launch tables/)).toBeInTheDocument();
  });

  it('flies each carried missile at the target, with time to impact and impact speed', async () => {
    await openWithTomcat();
    expect(screen.getByRole('img', { name: 'Side view chart' })).toBeInTheDocument();
    const cards = within(stats()).getAllByRole('listitem');
    expect(cards.map((c) => within(c).getByText(/×\d$/).textContent)).toEqual([
      'AIM-9M ×2',
      'AIM-54C ×6',
    ]);
    for (const card of cards) {
      expect(within(card).getByText('Time to impact')).toBeInTheDocument();
      expect(within(card).getByText('Impact speed')).toBeInTheDocument();
    }
    // The rest waits behind "show more".
    expect(within(stats()).queryByText('Max range here')).toBeNull();
    await userEvent.click(within(stats()).getByRole('button', { name: 'Show more stats' }));
    expect(within(stats()).getAllByText('Max range here')).toHaveLength(2);
    expect(within(stats()).getAllByText(/^Game table, 1 km M0\.90$/)).toHaveLength(2);
  });

  it('turns a hit into a miss when the target is out of reach', async () => {
    await openWithTomcat();
    const aim9 = () => within(stats()).getAllByRole('listitem')[0] as HTMLElement;
    expect(within(aim9()).getByText('Hit')).toBeInTheDocument();
    // A target 60 km out flying away is far beyond an AIM-9M's 60 s of life.
    fireEvent.change(screen.getByLabelText('Target range'), { target: { value: '60000' } });
    await userEvent.click(within(stats()).getByText('Going away'));
    expect(within(aim9()).getByText(/^Miss: /)).toBeInTheDocument();
    expect(missilesTab()).toHaveTextContent('No hit at 60.0 km');
  });

  it('warns when an infrared missile is launched beyond its seeker lock range', async () => {
    await openWithTomcat();
    expect(screen.queryByText(/seeker lock range of/)).toBeNull();
    fireEvent.change(screen.getByLabelText('Target range'), { target: { value: '15000' } });
    expect(
      screen.getByText('Beyond the 11.0 km seeker lock range of AIM-9M: launched unguided.'),
    ).toBeInTheDocument();
    const aim9 = within(stats()).getAllByRole('listitem')[0] as HTMLElement;
    expect(
      within(aim9).getByText('Miss: no seeker lock at launch, flies unguided'),
    ).toBeInTheDocument();
  });

  it('draws the side view stretched or at true scale', async () => {
    await openWithTomcat();
    expect(drawn.figure?.layout.yaxis?.scaleanchor).toBeUndefined();
    await userEvent.click(screen.getByText('True scale', { selector: 'label' }));
    expect(drawn.figure?.layout.yaxis?.scaleanchor).toBe('x');
    // The height scale only applies to the side view.
    await userEvent.click(screen.getByText('Speed', { selector: 'label' }));
    expect(screen.queryByText('True scale')).toBeNull();
  });

  it('switches between the side view and the time charts', async () => {
    await openWithTomcat();
    for (const chart of ['Speed', 'Distance to target', 'G margin']) {
      await userEvent.click(screen.getByText(chart, { selector: 'label' }));
      expect(screen.getByRole('img', { name: `${chart} chart` })).toBeInTheDocument();
    }
  });
});

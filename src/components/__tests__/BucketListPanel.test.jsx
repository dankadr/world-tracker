import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import BucketListPanel from '../BucketListPanel';

vi.mock('../../data/world.json', () => ({
  default: { features: [{ properties: { id: 'w', name: 'West Bay' } }] },
}));
vi.mock('../../data/countries', () => ({
  default: { n: { data: { features: [{ properties: { id: 'a', name: 'Amber Hill' } }] } } },
  countryList: [{ id: 'n', name: 'North Isles', flag: 'N' }],
}));

const place = (region_id, target_date = null, priority = 'medium') => ({
  tracker_id: 'n', region_id, target_date, priority,
});
const items = [
  { ...place('a', null, 'high'), notes: 'Sunset walk' },
  { ...place('w'), tracker_id: 'world' },
];
const button = (name) => screen.getByRole('button', { name });
const change = (element, value) => fireEvent.change(element, { target: { value } });

describe('Bucket list planner', () => {
  it.each([' AMber HiLL ', 'NORTH isles', 'sUNSet'])('searches for %s and clears', (term) => {
    render(<BucketListPanel items={items} />);
    change(screen.getByRole('searchbox'), term);
    expect(screen.getByText('Amber Hill')).toBeVisible();
    expect(screen.queryByText('West Bay')).toBeNull();
    expect(button('All 1')).toBeVisible();
    fireEvent.click(button('Clear search'));
    expect(screen.getByText('West Bay')).toBeVisible();
  });

  it('changes date groups at local midnight and rejects impossible dates', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2028, 1, 29, 23, 59, 59));
    render(<BucketListPanel items={[
      place('Tomorrow', '2028-03-01'), place('Today', '2028-02-29'),
      place('Yesterday', '2028-02-28'), place('February', '2028-02'),
      place('Missing'), place('Impossible', '2027-02-29'), place('Malformed', 'oops'),
    ]} />);
    fireEvent.click(button('Upcoming 3'));
    expect(screen.getByText('Today')).toBeVisible();
    expect(screen.getByText('February')).toBeVisible();
    fireEvent.click(button('Overdue 1'));
    expect(screen.getByText('Yesterday')).toBeVisible();
    act(() => vi.advanceTimersByTime(1000));
    expect(button('Overdue 3')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(button('Upcoming 1'));
    expect(screen.getByText('Tomorrow')).toBeVisible();
    fireEvent.click(button('Unscheduled 3'));
    expect(screen.getByText('Impossible')).toBeVisible();
    expect(screen.queryByText(/NaN/)).toBeNull();
  });

  it('orders high before medium and low even when medium was added first', () => {
    render(<BucketListPanel items={[
      place('Medium'), place('Low', null, 'low'), place('High', null, 'high'),
    ]} />);
    expect(screen.getAllByText(/^(High|Medium|Low)$/).map((node) => node.textContent))
      .toEqual(['High', 'Medium', 'Low']);
  });

  it('sorts across trackers and groups only for By tracker with all trackers', () => {
    render(<BucketListPanel items={[
      { ...place('France', null, 'low'), tracker_id: 'world' },
      place('Zürich', null, 'high'), place('Bern', null, 'low'),
      { ...place('Italy'), tracker_id: 'world' },
    ]} />);
    const order = () => screen.getAllByText(/^(France|Zürich|Bern|Italy)$/).map(node => node.textContent);
    expect(order()).toEqual(['Zürich', 'Italy', 'France', 'Bern']);
    expect(screen.queryByText('North Isles')).toBeNull();
    change(screen.getByLabelText('Sort bucket list'), 'tracker');
    expect(order()).toEqual(['Zürich', 'Bern', 'France', 'Italy']);
    expect(screen.getByText('North Isles').parentElement).toHaveTextContent('NNorth Isles2');
    expect(screen.getByText('World').parentElement).toHaveTextContent('🌍World2');
    change(screen.getByLabelText('Filter by tracker'), 'world');
    expect(screen.queryByText('World')).toBeNull();
    expect(order()).toEqual(['France', 'Italy']);
  });

  it.each(['oops', '2027-02-29', '2028-02-29'])('preserves legacy date %s on notes edits', (date) => {
    const item = Object.freeze(place('a', date));
    const onUpdate = vi.fn();
    render(<BucketListPanel items={[item]} onUpdate={onUpdate} />);
    expect(screen.queryByText(/NaN/)).toBeNull();
    fireEvent.click(button(/Amber Hill/));
    fireEvent.click(button(/Edit/));
    expect(screen.queryByLabelText('Target date')).toBeNull();
    expect(screen.getByText(/read-only/)).toHaveTextContent(date === '2028-02-29' ? date : 'Unscheduled');
    change(screen.getByLabelText('Notes'), 'Hike');
    fireEvent.click(button('Save'));
    expect(onUpdate).toHaveBeenCalledWith('n', 'a', {
      priority: 'medium', category: 'solo', notes: 'Hike',
    });
    expect(onUpdate.mock.calls[0][2]).not.toHaveProperty('target_date');
    expect(item).toEqual(place('a', date));
  });

  it.each([
    [null, '2028-03', { target_date: '2028-03' }],
    ['2028-02', '2028-03', { target_date: '2028-03' }],
    ['2028-02', '', { target_date: '' }],
    ['2028-02', '2028-02', {}],
  ])('saves month changes from %s to %s', (original, next, changes) => {
    const onUpdate = vi.fn();
    render(<BucketListPanel items={[place('a', original)]} onUpdate={onUpdate} />);
    fireEvent.click(button(/Amber Hill/));
    fireEvent.click(button(/Edit/));
    const input = screen.getByLabelText('Target date');
    expect(input).toHaveAttribute('type', 'month');
    change(input, '2028-04');
    change(input, next);
    fireEvent.click(button('Save'));
    expect(onUpdate.mock.calls[0][2]).toStrictEqual({
      priority: 'medium', category: 'solo', notes: null, ...changes,
    });
  });

  it('resets combined filters and distinguishes no matches from an empty list', () => {
    const { rerender } = render(<BucketListPanel items={items} />);
    change(screen.getByLabelText('Filter by tracker'), 'world');
    expect(button('All 1')).toBeVisible();
    fireEvent.click(button('High Priority 0'));
    change(screen.getByRole('searchbox'), 'sunset');
    expect(button('All 0')).toBeVisible();
    expect(screen.getByText('No matching places')).toBeVisible();
    fireEvent.click(button('Reset filters'));
    expect(button('All 2')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('searchbox')).toHaveValue('');
    expect(screen.getByLabelText('Filter by tracker')).toHaveValue('all');
    rerender(<BucketListPanel items={[]} />);
    expect(screen.getByText('Your bucket list is empty')).toBeVisible();
  });

  it('passes original IDs and edits through filtered item actions', () => {
    const actions = { onUpdate: vi.fn(), onDelete: vi.fn(), onMarkVisited: vi.fn() };
    render(<BucketListPanel items={items} {...actions} />);
    fireEvent.click(button('High Priority 1'));
    const disclosure = screen.getByRole('button', { name: /Amber Hill/ });
    expect(disclosure).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(disclosure);
    expect(disclosure).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(button(/Edit/));
    change(screen.getByLabelText('Notes'), 'Hike');
    fireEvent.click(button('Save'));
    expect(actions.onUpdate).toHaveBeenCalledWith('n', 'a', {
      notes: 'Hike', category: 'solo', priority: 'high',
    });
    fireEvent.click(button(/Mark Visited/));
    fireEvent.click(button(/Remove/));
    expect(actions.onMarkVisited).toHaveBeenCalledWith('n', 'a');
    expect(actions.onDelete).toHaveBeenCalledWith('n', 'a');
  });
});

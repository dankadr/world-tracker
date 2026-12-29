import { useState, useMemo, useEffect } from 'react';
import { localDay, validTarget } from './bucketDates';
import BucketListItem from './BucketListItem';
import countries from '../data/countries';
import { countryList } from '../data/countries';
import worldData from '../data/world.json';

const TABS = [
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'overdue', label: 'Overdue' },
  { id: 'unscheduled', label: 'Unscheduled' },
  { id: 'priority', label: 'High Priority' },
  { id: 'all', label: 'All' },
];

const SORT_OPTIONS = [
  { id: 'date', label: 'By date' },
  { id: 'priority', label: 'By priority' },
  { id: 'tracker', label: 'By tracker' },
  { id: 'newest', label: 'Newest first' },
];

const PRIORITY_ORDER = { high: 0, medium: 1, low: 2 };

// Build a lookup for region names
function getRegionName(trackerId, regionId) {
  if (trackerId === 'world') {
    const feature = worldData.features.find((f) => f.properties.id === regionId);
    return feature?.properties?.name || regionId;
  }
  const country = countries[trackerId];
  if (!country) return regionId;
  const feature = country.data?.features?.find((f) => f.properties.id === regionId);
  return feature?.properties?.name || regionId;
}

function getTrackerInfo(trackerId) {
  if (trackerId === 'world') return { name: 'World', flag: '🌍' };
  const c = countryList.find((c) => c.id === trackerId);
  return c ? { name: c.name, flag: c.flag } : { name: trackerId, flag: '🌐' };
}

export default function BucketListPanel({ items, onUpdate, onDelete, onMarkVisited, onClose, embedded = false }) {
  const [activeTab, setActiveTab] = useState('all');
  const [sortBy, setSortBy] = useState('priority');
  const [filterTracker, setFilterTracker] = useState('all');

  // Get unique trackers in the list
  const trackers = useMemo(() => {
    const set = new Set(items.map((i) => i.tracker_id));
    return Array.from(set).map((id) => ({ id, ...getTrackerInfo(id) }));
  }, [items]);

  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const [today, setToday] = useState(localDay);
  useEffect(() => {
    const midnight = new Date();
    midnight.setHours(24, 0, 0, 0);
    const timer = setTimeout(() => setToday(localDay()), midnight.getTime() - Date.now());
    return () => clearTimeout(timer);
  }, [today]);

  const trackerId = trackers.some((t) => t.id === filterTracker) ? filterTracker : 'all';

  function resetFilters() {
    setSearch('');
    setFilterTracker('all');
    setActiveTab('all');
  }

  const places = useMemo(() => items.map((item) => ({
    item,
    normalizedTarget: validTarget(item.target_date),
    regionName: getRegionName(item.tracker_id, item.region_id),
    trackerName: getTrackerInfo(item.tracker_id).name,
  })), [items]);

  const groups = useMemo(() => {
    const matches = { all: [], priority: [], upcoming: [], overdue: [], unscheduled: [] };
    for (const place of places) {
      if (trackerId !== 'all' && place.item.tracker_id !== trackerId) continue;
      const fields = [place.regionName, place.trackerName, place.item.notes];
      if (query && !fields.some((field) => String(field ?? '').toLowerCase().includes(query))) continue;

      matches.all.push(place);
      if (place.item.priority === 'high') matches.priority.push(place);
      const date = place.normalizedTarget;
      if (!date) matches.unscheduled.push(place);
      else if (date < today.slice(0, date.length)) matches.overdue.push(place);
      else matches.upcoming.push(place);
    }
    return matches;
  }, [places, query, trackerId, today]);

  const filteredItems = useMemo(() => {
    const filtered = [...groups[activeTab]];
    const effectiveSort = activeTab === 'upcoming' ? 'date' : sortBy;

    // Sort
    if (effectiveSort === 'date') {
      filtered.sort((a, b) => {
        if (!a.normalizedTarget && !b.normalizedTarget) return 0;
        if (!a.normalizedTarget) return 1;
        if (!b.normalizedTarget) return -1;
        return a.normalizedTarget.localeCompare(b.normalizedTarget);
      });
    } else if (effectiveSort === 'priority') {
      filtered.sort((a, b) => (PRIORITY_ORDER[a.item.priority] ?? 1) - (PRIORITY_ORDER[b.item.priority] ?? 1));
    } else if (effectiveSort === 'tracker') {
      filtered.sort((a, b) => a.item.tracker_id.localeCompare(b.item.tracker_id));
    } else if (effectiveSort === 'newest') {
      filtered.sort((a, b) => (b.item.created_at || '').localeCompare(a.item.created_at || ''));
    }

    return filtered;
  }, [groups, activeTab, sortBy]);

  function renderPlace({ item, regionName, normalizedTarget }) {
    return (
      <BucketListItem
        key={`${item.tracker_id}-${item.region_id}`}
        item={item}
        normalizedTarget={normalizedTarget}
        regionName={regionName}
        trackerFlag={getTrackerInfo(item.tracker_id).flag}
        onUpdate={onUpdate}
        onDelete={onDelete}
        onMarkVisited={onMarkVisited}
      />
    );
  }

  return (
    <div className="bucket-panel">
      <div className="bucket-panel-header">
        <div className="bucket-panel-title-row">
          <h2 className="bucket-panel-title">Bucket List</h2>
          {!embedded && onClose && (
            <button aria-label="Close bucket list" className="modal-close" onClick={onClose}>&times;</button>
          )}
        </div>
        <div className="bucket-panel-stats">
          <span className="bucket-stat" role="status">
            Showing {filteredItems.length} of {items.length} {items.length === 1 ? 'place' : 'places'}
          </span>
        </div>
      </div>

      <div className="bucket-controls">
        <input
          className="bucket-search"
          type="search"
          aria-label="Search destinations, trackers or notes"
          placeholder="Search destinations, trackers or notes"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {search && (
          <button className="bucket-tab" onClick={() => setSearch('')}>Clear search</button>
        )}
      </div>

      <div className="bucket-tabs" role="group" aria-label="Bucket list filters">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            aria-pressed={activeTab === tab.id}
            className={`bucket-tab ${activeTab === tab.id ? 'active' : ''}`}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
            <span className="bucket-tab-count">{groups[tab.id].length}</span>
          </button>
        ))}
      </div>

      <div className="bucket-controls">
        <select
          className="bucket-sort-select"
          aria-label="Sort bucket list"
          disabled={activeTab === 'upcoming'}
          value={activeTab === 'upcoming' ? 'date' : sortBy}
          onChange={(e) => setSortBy(e.target.value)}
        >
          {SORT_OPTIONS.map((s) => (
            <option key={s.id} value={s.id}>{s.label}</option>
          ))}
        </select>
        {trackers.length > 1 && (
          <select
            className="bucket-filter-select"
            aria-label="Filter by tracker"
            value={trackerId}
            onChange={(e) => setFilterTracker(e.target.value)}
          >
            <option value="all">All trackers</option>
            {trackers.map((t) => (
              <option key={t.id} value={t.id}>{t.flag} {t.name}</option>
            ))}
          </select>
        )}
        {(query || activeTab !== 'all' || trackerId !== 'all') && (
          <button className="bucket-tab" onClick={resetFilters}>Reset filters</button>
        )}
      </div>

      <div className="bucket-list">
        {filteredItems.length === 0 ? (
          <div className="bucket-empty">
            <span className="bucket-empty-icon" aria-hidden="true">○</span>
            <p className="bucket-empty-text">
              {items.length ? 'No matching places' : 'Your bucket list is empty'}
            </p>
            <p className="bucket-empty-hint">
              {items.length === 0
                ? 'Click the ☆ star on any region to add it here!'
                : 'Try another search or reset filters'}
            </p>
          </div>
        ) : (
          sortBy === 'tracker' && activeTab === 'all' && trackerId === 'all' ? (
            Object.entries(
              filteredItems.reduce((acc, place) => {
                const key = place.item.tracker_id;
                if (!acc[key]) acc[key] = [];
                acc[key].push(place);
                return acc;
              }, {})
            ).map(([trackerId, groupItems]) => {
              const tracker = getTrackerInfo(trackerId);
              return (
                <div key={trackerId} className="bucket-group">
                  <div className="bucket-group-header">
                    <span className="bucket-group-flag">{tracker.flag}</span>
                    <span className="bucket-group-name">{tracker.name}</span>
                    <span className="bucket-group-count">{groupItems.length}</span>
                  </div>
                  <div className="bucket-group-items">
                    {groupItems.map(renderPlace)}
                  </div>
                </div>
              );
            })
          ) : (
            filteredItems.map(renderPlace)
          )
        )}
      </div>
    </div>
  );
}

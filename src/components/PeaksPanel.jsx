import { useState, useMemo } from 'react';
import peaksData from '../data/peaks.json';
import usePeaksVisited from '../hooks/usePeaksVisited';
import { useTheme } from '../context/ThemeContext';
// Reuse the UNESCO panel shell/list styling (same layout, filters and
// dark/mobile behaviour) instead of duplicating ~460 lines of CSS.
import './UnescoPanel.css';

// Range order for grouping: the four curated ranges first, then the rest.
const RANGE_ORDER = ['Alps', 'Himalayas', 'Andes', 'Israel', 'Other'];
const ranges = RANGE_ORDER.filter((r) => peaksData.some((p) => p.range === r));

export default function PeaksPanel({ onClose }) {
  const { visitedPeaks, togglePeak, isSummited } = usePeaksVisited();
  const { dark } = useTheme();
  const [searchTerm, setSearchTerm] = useState('');
  const [rangeFilter, setRangeFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [isMobile] = useState(() => window.innerWidth <= 768);

  const filteredPeaks = useMemo(() => {
    return peaksData
      .filter((peak) => {
        if (searchTerm && !peak.name.toLowerCase().includes(searchTerm.toLowerCase())) {
          return false;
        }
        if (rangeFilter !== 'all' && peak.range !== rangeFilter) {
          return false;
        }
        if (statusFilter === 'summited' && !isSummited(peak.id)) {
          return false;
        }
        if (statusFilter === 'unsummited' && isSummited(peak.id)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => b.elevationM - a.elevationM);
  }, [searchTerm, rangeFilter, statusFilter, visitedPeaks, isSummited]);

  const stats = useMemo(() => {
    const summited = peaksData.filter((p) => visitedPeaks.has(p.id));
    const total = peaksData.length;
    const percentage = total > 0 ? ((summited.length / total) * 100).toFixed(1) : 0;
    const highest = summited.reduce(
      (best, p) => (!best || p.elevationM > best.elevationM ? p : best),
      null
    );
    return { summited: summited.length, total, percentage, highest };
  }, [visitedPeaks]);

  const groupedPeaks = useMemo(() => {
    const grouped = {};
    filteredPeaks.forEach((peak) => {
      if (!grouped[peak.range]) {
        grouped[peak.range] = [];
      }
      grouped[peak.range].push(peak);
    });
    return RANGE_ORDER.filter((r) => grouped[r]).map((r) => [r, grouped[r]]);
  }, [filteredPeaks]);

  return (
    <div className={`unesco-panel ${dark ? 'dark' : ''} ${isMobile ? 'mobile' : ''}`}>
      <div className="unesco-panel-header">
        <h2>⛰️ Mountain Peaks</h2>
        <button className="close-btn" onClick={onClose} aria-label="Close Mountain Peaks panel">✕</button>
      </div>

      <div className="unesco-top-section">
        <div className="unesco-stats">
          <div className="stat-main">
            <span className="stat-value">{stats.summited}</span>
            <span className="stat-total"> / {stats.total}</span>
            <span className="stat-label"> peaks summited ({stats.percentage}%)</span>
          </div>
          {stats.highest && (
            <div className="stat-types">
              <span>▲ Highest: {stats.highest.name} ({stats.highest.elevationM.toLocaleString()} m)</span>
            </div>
          )}
        </div>

        <div className="unesco-filters">
          <div className="unesco-search-row">
            <input
              type="text"
              placeholder="🔍 Search peaks..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="search-input"
            />
          </div>

          <div className="filter-row">
            <select value={rangeFilter} onChange={(e) => setRangeFilter(e.target.value)}>
              <option value="all">All Ranges</option>
              {ranges.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>

            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="all">All Status</option>
              <option value="summited">Summited</option>
              <option value="unsummited">Not Yet Summited</option>
            </select>
          </div>

          <div className="results-summary">
            <span>{filteredPeaks.length} peak{filteredPeaks.length === 1 ? '' : 's'} shown</span>
            {(searchTerm || rangeFilter !== 'all' || statusFilter !== 'all') && (
              <button
                type="button"
                className="clear-filters-btn"
                onClick={() => {
                  setSearchTerm('');
                  setRangeFilter('all');
                  setStatusFilter('all');
                }}
              >
                Clear
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="unesco-list">
        {filteredPeaks.length === 0 ? (
          <div className="no-results">No peaks found matching your filters.</div>
        ) : (
          groupedPeaks.map(([range, peaks]) => (
            <div key={range} className="country-group">
              <h3 className="country-header">
                {range} <span className="site-count">({peaks.length})</span>
              </h3>
              {peaks.map((peak) => (
                <div
                  key={peak.id}
                  className={`site-item ${isSummited(peak.id) ? 'visited' : ''}`}
                  onClick={() => togglePeak(peak.id)}
                >
                  <div className="site-checkbox">
                    {isSummited(peak.id) ? '✓' : ''}
                  </div>
                  <div className="site-info">
                    <div className="site-name">{peak.name}</div>
                    <div className="site-meta">
                      <span>📍 {peak.country}{peak.subrange ? ` · ${peak.subrange}` : ''}</span>
                      <span className="site-year">▲ {peak.elevationM.toLocaleString()} m</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

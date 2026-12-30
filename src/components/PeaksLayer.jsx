import { useEffect, useState } from 'react';
import { useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet.markercluster';
import 'leaflet.markercluster/dist/MarkerCluster.css';
import 'leaflet.markercluster/dist/MarkerCluster.Default.css';
import peaksData from '../data/peaks.json';
import usePeaksVisited from '../hooks/usePeaksVisited';
import { useTheme } from '../context/ThemeContext';
import './PeaksLayer.css';

// Triangle markers: summited = filled teal (the visited colour used across
// the map), not yet summited = hollow outline. DivIcon markers render in
// Leaflet's markerPane (z-index 600), above the country polygons, so unlike
// the vector UNESCO circleMarkers they need no dedicated pane for hit
// testing (see the unescoSitesPane note in WorldMap).
function peakIcon(summited, dark) {
  return L.divIcon({
    className: `peak-marker ${summited ? 'summited' : 'unsummited'} ${dark ? 'dark' : ''}`,
    html: '<span class="peak-triangle"></span>',
    iconSize: [18, 16],
    iconAnchor: [9, 15],
    popupAnchor: [0, -14],
  });
}

export default function PeaksLayer() {
  const map = useMap();
  const { visitedPeaks, togglePeak, isSummited } = usePeaksVisited();
  const { dark } = useTheme();
  const [clusterGroup, setClusterGroup] = useState(null);

  // Create marker cluster group on mount (same options as UnescoLayer)
  useEffect(() => {
    const cluster = L.markerClusterGroup({
      showCoverageOnHover: false,
      zoomToBoundsOnClick: true,
      spiderfyOnMaxZoom: true,
      removeOutsideVisibleBounds: true,
      animate: true,
      animateAddingMarkers: false,
      maxClusterRadius: 60,
      iconCreateFunction: (cluster) => {
        const childCount = cluster.getChildCount();
        let size = 'small';
        if (childCount > 50) size = 'large';
        else if (childCount > 20) size = 'medium';

        return L.divIcon({
          html: `<div><span>${childCount}</span></div>`,
          className: `marker-cluster marker-cluster-${size} peaks-cluster`,
          iconSize: L.point(40, 40),
        });
      },
    });

    map.addLayer(cluster);
    setClusterGroup(cluster);

    return () => {
      map.removeLayer(cluster);
    };
  }, [map]);

  // Create markers when data or summited state changes
  useEffect(() => {
    if (!clusterGroup) return;

    clusterGroup.clearLayers();

    peaksData.forEach((peak) => {
      const summited = isSummited(peak.id);

      const marker = L.marker([peak.lat, peak.lng], {
        icon: peakIcon(summited, dark),
        title: peak.name,
      });

      const rangeLabel = peak.subrange ? `${peak.range} · ${peak.subrange}` : peak.range;
      const popupContent = `
        <div class="peaks-popup" style="min-width: 200px;">
          <h3 style="margin: 0 0 8px 0; font-size: 14px; font-weight: 600;">⛰️ ${peak.name}</h3>
          <div style="font-size: 12px; color: ${dark ? '#999' : '#666'}; margin-bottom: 8px;">
            <div>📍 ${peak.country} · ${rangeLabel}</div>
            <div>▲ ${peak.elevationM.toLocaleString()} m</div>
          </div>
          <button
            onclick="window.peaksTogglePeak('${peak.id}')"
            style="
              width: 100%;
              padding: 6px 12px;
              background: ${summited ? '#dc3545' : '#2B7A8C'};
              color: white;
              border: none;
              border-radius: 4px;
              cursor: pointer;
              font-size: 12px;
              font-weight: 500;
            "
          >
            ${summited ? '✓ Summited' : 'Mark as Summited'}
          </button>
        </div>
      `;

      marker.bindPopup(popupContent, {
        className: 'peaks-site-popup',
        maxWidth: 250,
      });

      clusterGroup.addLayer(marker);
    });
  }, [clusterGroup, visitedPeaks, isSummited, dark]);

  // Register global toggle function for popup buttons (same pattern as
  // window.unescoToggleSite in UnescoLayer)
  useEffect(() => {
    window.peaksTogglePeak = (peakId) => {
      togglePeak(peakId);
    };
    return () => {
      delete window.peaksTogglePeak;
    };
  }, [togglePeak]);

  return null;
}

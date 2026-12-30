import { useRef, useCallback, useEffect, useState, useMemo } from 'react';
import { MapContainer, GeoJSON, TileLayer, Pane, useMap } from 'react-leaflet';
import L from 'leaflet';
import CoastlineDetail from './CoastlineDetail';
import { useTheme } from '../context/ThemeContext';
import MapLayerControl, { LAYERS } from './MapLayerControl';
import FriendOverlayLegend from './FriendOverlayLegend';
import ComparisonLegend from './ComparisonLegend';
import UnescoLayer from './UnescoLayer';
import PeaksLayer from './PeaksLayer';
import MapSearch from './MapSearch';
import worldData from '../data/world.json';
import { applyEasterEggModifications, isGreaterIsraelEnabled } from '../utils/easterEggs';

export function computeZoomFactor(zoom) {
  if (zoom <= 6) return 1;
  if (zoom >= 10) return 0;
  return (10 - zoom) / 4;
}

const VISITED_COLOR = '#2B7A8C';
const VISITED_HOVER = '#1E5E6E';

const TRACKED_COUNTRY_IDS = {
  ch: 'ch',
  us: 'us',
  no: 'no',
  ca: 'ca',
  jp: 'jp',
  au: 'au',
  ph: 'ph',
  br: 'br',
  fr: 'fr',
  de: 'de',
  it: 'it',
  es: 'es',
  mx: 'mx',
  gb: 'gb',
  in: 'in',
  nz: 'nz',
  ar: 'ar',
};

const UNVISITED_STYLE = {
  fillColor: '#cfd8dc',
  fillOpacity: 0.4,
  color: 'rgba(0, 0, 0, 0.1)',
  weight: 0.5,
  lineJoin: 'round',
  lineCap: 'round',
};

const VISITED_STYLE = {
  fillColor: VISITED_COLOR,
  fillOpacity: 0.5,
  color: 'transparent',
  weight: 0,
  lineJoin: 'round',
  lineCap: 'round',
};

const TRACKED_STYLE = UNVISITED_STYLE;

const TRACKED_VISITED_STYLE = VISITED_STYLE;

const WISHLIST_STYLE = {
  fillColor: '#f1c40f',
  fillOpacity: 0.25,
  color: 'rgba(241, 196, 15, 0.7)',
  weight: 1,
  dashArray: '5 4',
  lineJoin: 'round',
  lineCap: 'round',
};

const FRIEND_LABEL_LAYERS = {
  light: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
  dark: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
};

function syncFeatureTestAttributes(layer, { id, name, isVisited, isWishlisted, isGameTarget }) {
  const el = layer.getElement?.();
  if (!el) return;
  el.setAttribute('data-country-id', id);
  el.setAttribute('data-country-name', name);
  el.setAttribute('data-visited', String(Boolean(isVisited)));
  el.setAttribute('data-wishlisted', String(Boolean(isWishlisted)));
  el.setAttribute('data-game-target', String(Boolean(isGameTarget)));
}

function GameFocuser({ targetId, geoJsonRef }) {
  const map = useMap();
  useEffect(() => {
    if (!targetId || !geoJsonRef.current) return;
    geoJsonRef.current.eachLayer((l) => {
      if (l.feature?.properties?.id === targetId) {
        try {
          map.fitBounds(l.getBounds(), { padding: [60, 60], maxZoom: 6, animate: true });
        } catch (_) {}
      }
    });
  }, [targetId, map, geoJsonRef]);
  return null;
}

function MapController({ center, zoom }) {
  const map = useMap();
  const initialized = useRef(false);
  useEffect(() => {
    if (!initialized.current) {
      map.setView(center, zoom);
      initialized.current = true;
    }
  }, [map, center, zoom]);
  return null;
}

// Leaflet measures its container once at mount. On iOS Safari the visible
// viewport changes after mount (dynamic toolbar, rotation, bottom-sheet
// layout settling) and the height:100% chain grows the container, but
// Leaflet keeps the stale size and only paints tiles in the measured area,
// leaving a gray band below. Keep Leaflet's size in sync with the container.
function MapSizeSync() {
  const map = useMap();
  useEffect(() => {
    let raf = 0;
    const sync = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => map.invalidateSize());
    };
    sync();
    const container = map.getContainer?.();
    const observer = typeof ResizeObserver !== 'undefined' && container
      ? new ResizeObserver(sync)
      : null;
    observer?.observe(container);
    window.addEventListener('resize', sync);
    window.addEventListener('orientationchange', sync);
    window.visualViewport?.addEventListener('resize', sync);
    return () => {
      cancelAnimationFrame(raf);
      observer?.disconnect();
      window.removeEventListener('resize', sync);
      window.removeEventListener('orientationchange', sync);
      window.visualViewport?.removeEventListener('resize', sync);
    };
  }, [map]);
  return null;
}

function OverlayFader({ gameModeRef, gameMode }) {
  const map = useMap();

  useEffect(() => {
    const pane = map.getPane('countryPane');
    if (!pane) return;

    function onZoomEnd() {
      if (gameModeRef.current) {
        pane.style.opacity = 1;
        return;
      }
      pane.style.opacity = computeZoomFactor(map.getZoom());
    }

    // Apply at mount time AND whenever gameMode changes
    onZoomEnd();

    map.on('zoomend', onZoomEnd);
    return () => { map.off('zoomend', onZoomEnd); };
  }, [map, gameModeRef, gameMode]); // gameMode triggers re-run when game mode activates/deactivates

  return null;
}

function FriendsWorldOverlay({ worldData, friendOverlayData }) {
  // Build a map: countryId -> [{ name, color }]
  const friendsByCountry = useMemo(() => {
    const map = {};
    Object.entries(friendOverlayData).forEach(([, data]) => {
      const countries = data.world?.countries || [];
      countries.forEach((cId) => {
        if (!map[cId]) map[cId] = [];
        map[cId].push({ name: data.name || 'Friend', color: data.color });
      });
    });
    return map;
  }, [friendOverlayData]);

  // Filter world GeoJSON to only friend-visited countries
  const overlayData = useMemo(() => ({
    type: 'FeatureCollection',
    features: worldData.features.filter((f) => friendsByCountry[f.properties.id]),
  }), [worldData, friendsByCountry]);

  const getStyle = useCallback((feature) => {
    const friends = friendsByCountry[feature.properties.id];
    if (!friends || friends.length === 0) return { fillOpacity: 0, weight: 0 };
    // Use first friend's color with transparency
    return {
      fillColor: friends[0].color,
      fillOpacity: 0.3,
      color: friends[0].color,
      weight: 1,
      dashArray: '4 3',
    };
  }, [friendsByCountry]);

  const onEachFeature = useCallback((feature, layer) => {
    const friends = friendsByCountry[feature.properties.id];
    if (!friends) return;
    const names = friends.map((f) => f.name).join(', ');
    layer.bindTooltip(`${feature.properties.name}<br/><span style="opacity:0.7;font-size:0.85em">Visited by: ${names}</span>`, {
      sticky: true,
      className: 'canton-tooltip',
      direction: 'top',
      offset: [0, -10],
    });
    // Make non-interactive (no click)
    layer.options.interactive = true;
    layer.on('click', (e) => { L.DomEvent.stopPropagation(e); });
  }, [friendsByCountry]);

  if (overlayData.features.length === 0) return null;

  return (
    <GeoJSON
      key={`friends-overlay-${JSON.stringify(Object.keys(friendOverlayData))}`}
      data={overlayData}
      style={getStyle}
      onEachFeature={onEachFeature}
      pane="overlayPane"
    />
  );
}

const COMPARISON_COLORS = {
  both: '#27AE60',
  onlyMe: '#3498DB',
  onlyFriend: '#E74C3C',
};

function ComparisonWorldOverlay({ worldData, visited, friendVisited, friendName }) {
  const friendSet = useMemo(() => new Set(friendVisited || []), [friendVisited]);

  const classify = useCallback((id) => {
    const me = visited.has(id);
    const them = friendSet.has(id);
    if (me && them) return 'both';
    if (me) return 'onlyMe';
    if (them) return 'onlyFriend';
    return null;
  }, [visited, friendSet]);

  const overlayData = useMemo(() => ({
    type: 'FeatureCollection',
    features: worldData.features.filter((f) => classify(f.properties.id) !== null),
  }), [worldData, classify]);

  const getStyle = useCallback((feature) => {
    const cat = classify(feature.properties.id);
    if (!cat) return { fillOpacity: 0, weight: 0 };
    return {
      fillColor: COMPARISON_COLORS[cat],
      fillOpacity: 0.45,
      color: COMPARISON_COLORS[cat],
      weight: 1,
    };
  }, [classify]);

  const onEachFeature = useCallback((feature, layer) => {
    const cat = classify(feature.properties.id);
    const labels = { both: 'Both visited', onlyMe: 'Only you', onlyFriend: `Only ${friendName?.split(' ')[0] || 'friend'}` };
    layer.bindTooltip(
      `${feature.properties.name}<br/><span style="opacity:0.7;font-size:0.85em">${labels[cat] || ''}</span>`,
      { sticky: true, className: 'canton-tooltip', direction: 'top', offset: [0, -10] }
    );
    layer.on('click', (e) => { L.DomEvent.stopPropagation(e); });
  }, [classify, friendName]);

  if (overlayData.features.length === 0) return null;

  return (
    <GeoJSON
      key={`comparison-overlay-${visited.size}-${friendSet.size}`}
      data={overlayData}
      style={getStyle}
      onEachFeature={onEachFeature}
      pane="overlayPane"
    />
  );
}

function FlyToTarget({ target, geoJsonRef, onDone }) {
  const map = useMap();
  useEffect(() => {
    if (!target) return;
    if (target.type === 'country') {
      geoJsonRef.current?.eachLayer((l) => {
        if (l.feature?.properties?.id === target.id) {
          try { map.fitBounds(l.getBounds(), { padding: [60, 60] }); } catch (_) {}
        }
      });
    } else if (target.type === 'latlng') {
      map.flyTo([target.lat, target.lng], 6, { duration: 1.2 });
    }
    onDone?.();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);
  return null;
}

function FitVisited({ visited, geoJsonRef }) {
  const map = useMap();
  const buttonRef = useRef(null);

  useEffect(() => {
    const el = buttonRef.current;
    if (!el) return;
    L.DomEvent.disableClickPropagation?.(el);
    L.DomEvent.disableScrollPropagation?.(el);
  }, []);

  const handleClick = () => {
    const bounds = L.latLngBounds([]);
    geoJsonRef.current?.eachLayer((l) => {
      if (visited.has(l.feature?.properties?.id)) {
        bounds.extend(l.getBounds());
      }
    });
    if (bounds.isValid()) map.fitBounds(bounds, { padding: [40, 40] });
  };
  return (
    <button
      ref={buttonRef}
      type="button"
      className="fit-visited-btn leaflet-control"
      onClick={handleClick}
      title="Zoom to visited countries"
      aria-label="Zoom to visited countries"
    >
      ⊡ Zoom to visited
    </button>
  );
}

export default function WorldMap({ visited, onToggle, onExploreCountry, friendsActive, onFriendsToggle, friendOverlayData, comparisonFriend, onExitComparison, wishlist, comparisonMode, gameMode, flyToTarget, onFlyToDone }) {
  const geoJsonRef = useRef(null);
  // Use refs so event handlers always read current values even with stale closures
  const gameModeRef = useRef(gameMode);
  gameModeRef.current = gameMode; // sync update — no async window
  const comparisonModeRef = useRef(comparisonMode);
  useEffect(() => { comparisonModeRef.current = comparisonMode; }, [comparisonMode]);
  const visitedRef = useRef(visited);
  useEffect(() => { visitedRef.current = visited; }, [visited]);
  const wishlistRef = useRef(wishlist);
  useEffect(() => { wishlistRef.current = wishlist; }, [wishlist]);
  const { dark } = useTheme();

  // Brighter teal in dark mode so visited countries read against dark tiles
  const visitedStyle = useMemo(() => ({
    ...VISITED_STYLE,
    fillColor: dark ? '#4DAEC0' : '#2B7A8C',
  }), [dark]);
  // Ref so Leaflet event-handler closures (set up at mount) always read the latest value
  const visitedStyleRef = useRef(visitedStyle);
  useEffect(() => { visitedStyleRef.current = visitedStyle; }, [visitedStyle]);

  const [activeLayerId, setActiveLayerId] = useState('streets');
  const [wishlistActive, setWishlistActive] = useState(true);
  const wishlistActiveRef = useRef(wishlistActive);
  useEffect(() => { wishlistActiveRef.current = wishlistActive; }, [wishlistActive]);
  const [unescoActive, setUnescoActive] = useState(false);
  const [peaksActive, setPeaksActive] = useState(false);
  const [greaterIsraelEnabled, setGreaterIsraelEnabled] = useState(() => isGreaterIsraelEnabled());

  // Listen for easter egg toggles
  useEffect(() => {
    function handleEasterEggToggle(e) {
      if (e.detail === 'greater-israel') {
        setGreaterIsraelEnabled(isGreaterIsraelEnabled());
      }
    }
    window.addEventListener('easter-egg-toggle', handleEasterEggToggle);
    return () => window.removeEventListener('easter-egg-toggle', handleEasterEggToggle);
  }, []);

  // Apply easter egg modifications to world data
  const modifiedWorldData = useMemo(
    () => applyEasterEggModifications(worldData, greaterIsraelEnabled),
    [greaterIsraelEnabled]
  );

  // Imperatively update game-mode styles (react-leaflet GeoJSON doesn't reliably re-apply
  // the style prop when correctId/incorrectId change, especially on mobile)
  useEffect(() => {
    if (!gameMode) return;
    const layer = geoJsonRef.current;
    if (!layer) return;
    layer.eachLayer((l) => {
      const id = l.feature?.properties?.id;
      if (!id) return;
      if (id === gameMode.correctId) {
        l.setStyle({ fillColor: '#22c55e', fillOpacity: 0.8, color: '#fff', weight: 2 });
      } else if (id === gameMode.incorrectId) {
        l.setStyle({ fillColor: '#ef4444', fillOpacity: 0.8, color: '#fff', weight: 2 });
      } else if (id === gameMode.targetId && gameMode.revealTarget) {
        l.setStyle({ fillColor: '#2563eb', fillOpacity: 0.9, color: '#fff', weight: 3 });
        l.getElement()?.classList.add('map-target-pulse');
      } else {
        l.setStyle({ fillColor: '#cfd8dc', fillOpacity: 0.3, color: 'rgba(0,0,0,0.05)', weight: 0.5 });
        l.getElement()?.classList.remove('map-target-pulse');
      }
      syncFeatureTestAttributes(l, {
        id,
        name: l.feature?.properties?.name || id,
        isVisited: visitedRef.current.has(id),
        isWishlisted: wishlistActiveRef.current && wishlistRef.current?.has(id),
        isGameTarget: id === gameMode.targetId,
      });
    });
  }, [gameMode]);

  // Update GeoJSON styles when visited set changes (without remounting)
  useEffect(() => {
    if (gameMode) return;
    const layer = geoJsonRef.current;
    if (!layer) return;
    layer.eachLayer((l) => {
      const id = l.feature?.properties?.id;
      if (!id) return;
      const isVisited = visited.has(id);
      const isWishlisted = wishlistActive && wishlist?.has(id);
      const isTracked = id in TRACKED_COUNTRY_IDS;
      const isGreaterIsrael = greaterIsraelEnabled && id === 'il';
      let style;
      if (isVisited && isTracked) style = visitedStyle;
      else if (isVisited) style = visitedStyle;
      else if (isWishlisted) style = WISHLIST_STYLE;
      else if (isTracked) style = TRACKED_STYLE;
      else style = UNVISITED_STYLE;
      if (isGreaterIsrael) {
        style = { ...style, color: 'transparent', weight: 0 };
      }
      l.setStyle(style);
      syncFeatureTestAttributes(l, {
        id,
        name: l.feature?.properties?.name || id,
        isVisited,
        isWishlisted,
        isGameTarget: false,
      });
    });
  }, [visited, wishlist, wishlistActive, greaterIsraelEnabled, gameMode, visitedStyle]);

  const getStyle = useCallback(
    (feature) => {
      const id = feature.properties.id;

      // Game mode overrides all other styles
      if (gameMode) {
        if (id === gameMode.correctId)   return { fillColor: '#22c55e', fillOpacity: 0.8, color: '#fff', weight: 2 };
        if (id === gameMode.incorrectId) return { fillColor: '#ef4444', fillOpacity: 0.8, color: '#fff', weight: 2 };
        if (id === gameMode.targetId && gameMode.revealTarget) return { fillColor: '#2563eb', fillOpacity: 0.9, color: '#fff', weight: 3 };
        return { fillColor: '#cfd8dc', fillOpacity: 0.3, color: 'rgba(0,0,0,0.05)', weight: 0.5 };
      }

      const isVisited = visited.has(id);
      const isWishlisted = wishlistActive && wishlist?.has(id);
      const isTracked = id in TRACKED_COUNTRY_IDS;
      const isGreaterIsrael = greaterIsraelEnabled && id === 'il';

      let style;
      if (isVisited && isTracked) style = { ...visitedStyle };
      else if (isVisited) style = { ...visitedStyle };
      else if (isWishlisted) style = { ...WISHLIST_STYLE };
      else if (isTracked) style = { ...TRACKED_STYLE };
      else style = { ...UNVISITED_STYLE };

      if (isGreaterIsrael) {
        style.color = 'transparent';
        style.weight = 0;
      }

      return style;
    },
    [visited, wishlist, wishlistActive, greaterIsraelEnabled, gameMode, visitedStyle]
  );

  const onEachFeature = useCallback(
    (feature, layer) => {
      const { id, name } = feature.properties;
      const isTracked = id in TRACKED_COUNTRY_IDS;
      const isGreaterIsrael = greaterIsraelEnabled && id === 'il';

      if (!gameModeRef.current) {
        layer.bindTooltip(name, {
          sticky: true,
          className: 'canton-tooltip',
          direction: 'top',
          offset: [0, -10],
        });
      }

      layer.on({
        add: (e) => {
          const el = e.target.getElement?.();
          if (el) el.style.webkitTapHighlightColor = 'rgba(46,204,113,0.15)';
          syncFeatureTestAttributes(e.target, {
            id,
            name,
            isVisited: visitedRef.current.has(id),
            isWishlisted: wishlistActiveRef.current && wishlistRef.current?.has(id),
            isGameTarget: gameModeRef.current?.targetId === id,
          });
        },
        mouseover: (e) => {
          if (gameModeRef.current) return;
          const target = e.target;
          const isVisited = visitedRef.current.has(id);
          const isWishlisted = wishlistActiveRef.current && wishlistRef.current?.has(id);
          target.setStyle({
            fillColor: isVisited ? VISITED_HOVER : isWishlisted ? '#f1c40f' : '#b0bec5',
            fillOpacity: isVisited ? 0.7 : isWishlisted ? 0.35 : 0.55,
            color: isGreaterIsrael ? 'transparent' : 'rgba(255, 255, 255, 0.9)',
            weight: isGreaterIsrael ? 0 : 2,
          });
          target.bringToFront();
        },
        mouseout: (e) => {
          if (gameModeRef.current) return;
          const target = e.target;
          const isVisited = visitedRef.current.has(id);
          const isWishlisted = wishlistActiveRef.current && wishlistRef.current?.has(id);
          let style;
          if (isVisited && isTracked) style = visitedStyleRef.current;
          else if (isVisited) style = visitedStyleRef.current;
          else if (isWishlisted) style = WISHLIST_STYLE;
          else if (isTracked) style = TRACKED_STYLE;
          else style = UNVISITED_STYLE;
          if (isGreaterIsrael) {
            style = { ...style, color: 'transparent', weight: 0 };
          }
          target.setStyle(style);
        },
        click: (e) => {
          if (gameModeRef.current) {
            gameModeRef.current.onCountryClick?.(id);
            return;
          }
          if (comparisonModeRef.current) return;
          onToggle(id);
          const target = e.target;
          const willBeVisited = !visitedRef.current.has(id);
          const finalStyle = willBeVisited
            ? visitedStyleRef.current
            : (isTracked ? TRACKED_STYLE : UNVISITED_STYLE);
          syncFeatureTestAttributes(target, {
            id,
            name,
            isVisited: willBeVisited,
            isWishlisted: wishlistActiveRef.current && wishlistRef.current?.has(id),
            isGameTarget: false,
          });
          target.setStyle({ fillOpacity: 0.85, weight: 2, color: 'rgba(255,255,255,0.7)' });
          setTimeout(() => target.setStyle({ fillOpacity: 0.7, weight: 1.5 }), 120);
          setTimeout(() => target.setStyle({ fillOpacity: 0.6, weight: 1 }), 250);
          setTimeout(() => target.setStyle(finalStyle), 400);
        },
      });
    },
    [onToggle, greaterIsraelEnabled]
  );

  useEffect(() => {
    function handleToggle(e) {
      onToggle(e.detail);
    }
    document.addEventListener('world-toggle', handleToggle);
    return () => {
      document.removeEventListener('world-toggle', handleToggle);
    };
  }, [onToggle]);

  // Active base layer (game mode always uses Clean). The Labels layer
  // stacks a reference (labels) overlay on top of the gray base.
  const activeLayer = gameMode
    ? LAYERS[0]
    : LAYERS.find((l) => l.id === activeLayerId) ?? LAYERS[0];
  const tileUrl = dark ? activeLayer.dark : activeLayer.light;
  const labelOverlayUrl = dark ? activeLayer.darkOverlay : activeLayer.lightOverlay;

  return (
    <div data-testid="world-map-container" style={{ height: '100%' }}>
      <MapContainer
        center={[20, 0]}
        zoom={2}
        className="swiss-map world-map"
        zoomControl={true}
        scrollWheelZoom={true}
        minZoom={2}
        maxZoom={18}
        worldCopyJump={true}
        maxBounds={[[-90, -Infinity], [90, Infinity]]}
        maxBoundsViscosity={0.7}
      >
        <MapController center={[20, 0]} zoom={2} />
        <MapSizeSync />
        {!gameMode && <CoastlineDetail tracker="world" data={modifiedWorldData} />}
        <OverlayFader gameModeRef={gameModeRef} gameMode={gameMode} />
        {gameMode?.targetId && gameMode?.revealTarget && <GameFocuser targetId={gameMode.targetId} geoJsonRef={geoJsonRef} />}
        <TileLayer
          key={`${activeLayer.id}-${dark ? 'dark' : 'light'}`}
          attribution={activeLayer.attribution}
          url={tileUrl}
          maxNativeZoom={activeLayer.maxNativeZoom}
        />
        {labelOverlayUrl && (
          <Pane name="labelOverlayPane" style={{ zIndex: 450, pointerEvents: 'none' }}>
            <TileLayer
              key={`label-overlay-${dark ? 'dark' : 'light'}`}
              url={labelOverlayUrl}
              maxNativeZoom={activeLayer.maxNativeZoom}
              noWrap={false}
            />
          </Pane>
        )}
        {/* The Labels layer already renders the same reference tiles, so the
            Friends overlay is only needed when Labels is not active;
            rendering both darkens label edges and duplicates tile work. */}
        {friendsActive && !comparisonFriend && !labelOverlayUrl && (
          <Pane name="friendLabelsPane" style={{ zIndex: 450, pointerEvents: 'none' }}>
            <TileLayer
              key={`friend-labels-${dark ? 'dark' : 'light'}`}
              url={dark ? FRIEND_LABEL_LAYERS.dark : FRIEND_LABEL_LAYERS.light}
              maxNativeZoom={16}
              opacity={0.95}
              noWrap={false}
            />
          </Pane>
        )}
        <Pane name="countryPane" style={{ zIndex: 400 }}>
          <GeoJSON
            key={`world-geojson-${greaterIsraelEnabled}`}
            ref={geoJsonRef}
            data={modifiedWorldData}
            style={getStyle}
            onEachFeature={onEachFeature}
          />
        </Pane>
        {friendsActive && !comparisonFriend && friendOverlayData && Object.keys(friendOverlayData).length > 0 && (
          <FriendsWorldOverlay
            worldData={modifiedWorldData}
            friendOverlayData={friendOverlayData}
          />
        )}
        {comparisonFriend && (
          <ComparisonWorldOverlay
            worldData={modifiedWorldData}
            visited={visited}
            friendVisited={comparisonFriend.visited}
            friendName={comparisonFriend.name}
          />
        )}
        {!gameMode && <MapLayerControl
          onLayerChange={setActiveLayerId}
          onFriendsToggle={onFriendsToggle}
          friendsActive={friendsActive}
          onWishlistToggle={setWishlistActive}
          wishlistActive={wishlistActive}
          onUnescoToggle={setUnescoActive}
          unescoActive={unescoActive}
          onPeaksToggle={setPeaksActive}
          peaksActive={peaksActive}
        />}
        {/* Vector UNESCO sites must be above country polygons, otherwise
            the latter intercept real pointer input on land. Keep this pane
            mounted when the overlay is off so Leaflet can reuse its renderer. */}
        <Pane name="unescoSitesPane" style={{ zIndex: 460 }}>
          {unescoActive && <UnescoLayer />}
        </Pane>
        {/* Peak markers are DivIcons in the markerPane (above country
            polygons), so no dedicated pane is needed; see PeaksLayer. */}
        {peaksActive && <PeaksLayer />}
        {flyToTarget && <FlyToTarget target={flyToTarget} geoJsonRef={geoJsonRef} onDone={onFlyToDone} />}
        {!gameMode && <MapSearch geoJsonRef={geoJsonRef} searchWorldData={modifiedWorldData} />}
        {!gameMode && visited.size > 0 && <FitVisited visited={visited} geoJsonRef={geoJsonRef} />}
        {friendsActive && !comparisonFriend && friendOverlayData && Object.keys(friendOverlayData).length > 0 && (
          <FriendOverlayLegend friendOverlayData={friendOverlayData} />
        )}
        {comparisonFriend && (
          <ComparisonLegend
            friendName={comparisonFriend.name}
            friendPicture={comparisonFriend.picture}
            onClose={onExitComparison}
          />
        )}
      </MapContainer>
    </div>
  );
}

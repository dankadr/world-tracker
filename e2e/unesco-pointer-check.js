import { expect,test } from '@playwright/test';

const leafCssHost='unpkg.com';
const transparentTile=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL0sAAAAASUVORK5CYII=','base64');

export function registerUnescoPointerRegression(){
  test('map stylesheet and UNESCO pointer popup survive offline CDN and overlay remount',async({page,isMobile})=>{
    // Real browser and native inputs. Keep network local; remote imagery is a stable
    // fixture (not a dependency on a tile provider), and remote CSS is unavailable.
    const local=new URL(test.info().project.use.baseURL);
    const blockedCSS=[];
    await page.route('**/*',async route=>{
      const req=route.request(), u=new URL(req.url());
      if(u.origin===local.origin) return route.continue();
      if(u.hostname===leafCssHost && u.pathname.endsWith('/leaflet.css')) blockedCSS.push(u.pathname);
      if(req.resourceType()==='image') return route.fulfill({contentType:'image/png',body:transparentTile});
      return route.abort();
    });
    await page.addInitScript(()=>{
      localStorage.clear();sessionStorage.clear();
      localStorage.setItem('swiss-tracker-onboarding-done','true');
      localStorage.setItem('onboarding-dismissed','true');
      localStorage.setItem('swiss-tracker-guest','true');
    });
    await page.goto('/');
    const map=page.getByTestId('world-map-container');
    await expect(map).toBeVisible();
    const leaflet=map.locator('.leaflet-container');
    await expect(leaflet).toHaveCSS('overflow','hidden');
    await expect(leaflet.locator('.leaflet-map-pane')).toHaveCSS('position','absolute');
    await expect(map.locator('[data-country-id="ch"]').first()).toBeVisible();
    expect(blockedCSS).toEqual([]);
    const overlay=async()=>{
      if (!await map.locator('.layer-options').isVisible()) await page.getByTitle('Map style').click();
      await map.getByRole('button',{name:/UNESCO Sites/}).click();
      if (await map.locator('.layer-options').isVisible()) await page.getByTitle('Map style').click();
    };
    if (isMobile) {
      const search = page.getByPlaceholder('Search country or city…');
      await search.fill('Paris');
      await map.locator('.map-search-result-btn').filter({hasText:'Paris'}).first().click();
      await page.waitForTimeout(2800);
    }
    await overlay();
    await expect(map.locator('.unesco-marker,.unesco-cluster').first()).toBeAttached();
    // A valid point is physically hit-testable by the browser, not merely
    // a bounding box that may be clipped/covered or located outside the viewport.
    const pick=async(selector)=>page.evaluate(sel=>{
      const map=document.querySelector('.leaflet-container'), bounds=map.getBoundingClientRect();
      for(const [index,el] of [...map.querySelectorAll(sel)].entries()){
        const r=el.getBoundingClientRect();
        // Unvisited SVG markers are hollow. Their centers can correctly miss; the
        // painted stroke is an equally valid physical target.
        for (const [dx,dy] of [[.5,.5],[.08,.5],[.92,.5],[.5,.08],[.5,.92],[.2,.2],[.8,.2],[.2,.8],[.8,.8]]) {
          const x=r.x+r.width*dx,y=r.y+r.height*dy;
          if(x<=Math.max(0,bounds.left)+8||x>=Math.min(innerWidth,bounds.right)-8||
             y<=Math.max(0,bounds.top)+16||y>=Math.min(innerHeight,bounds.bottom)-8)continue;
          if(el.contains(document.elementFromPoint(x,y)))return{x,y,index,dx,dy};
        }
      }
      return null;
    },selector);
    const input=async point=>{expect(point).not.toBeNull();if(isMobile)await page.touchscreen.tap(point.x,point.y);else await page.mouse.click(point.x,point.y);};
    await page.waitForTimeout(700);
    let point=await pick('.unesco-marker');
    for(let i=0;!point&&i<8;i++){
      const cluster=await pick('.unesco-cluster');
      if(!cluster) { await page.waitForTimeout(1000); point=await pick('.unesco-marker'); continue; }
      await input(cluster);
      // Markercluster zoom/spiderfy animation settles before choosing new real coordinates.
      await page.waitForFunction(()=>!document.querySelector('.leaflet-cluster-anim'));
      await page.waitForTimeout(400);
      point=await pick('.unesco-marker');
    }
    expect(point).not.toBeNull();
    const selectedMarker=await map.locator('.unesco-marker').nth(point.index).elementHandle();
    const prePopupBox=await selectedMarker.boundingBox();
    await input(point);
    const popup=map.locator('.unesco-site-popup');
    await expect(popup).toBeVisible();
    const title=await popup.locator('h3').innerText();
    await popup.locator('a.leaflet-popup-close-button').click();
    await expect(popup).not.toBeVisible();
    // Re-select the physical marker using its post-auto-pan geometry, not stale coordinates.
    // Marking it visited leaves a unique .visited marker after the overlay rebuild.
    const current=await selectedMarker.boundingBox();
    expect(current).not.toBeNull();
    await test.info().attach('marker-geometry-before-after-popup', {body: JSON.stringify({before:prePopupBox, after:current}), contentType:'application/json'});
    await input({x:current.x+current.width*point.dx,y:current.y+current.height*point.dy});
    await expect(popup).toBeVisible();
    await expect(popup.locator('h3')).toHaveText(title);
    const selected=title;
    await popup.getByRole('button',{name:'Mark as Visited'}).click();
    await expect(map.locator('.unesco-marker.visited')).toHaveCount(1);
    await overlay();
    await expect(map.locator('.unesco-marker,.unesco-cluster')).toHaveCount(0);
    await overlay();
    await expect(map.locator('.unesco-marker.visited')).toHaveCount(1);
    await expect.poll(()=>pick('.unesco-marker.visited')).not.toBeNull();
    await input(await pick('.unesco-marker.visited'));
    await expect(popup.locator('h3')).toHaveText(selected);
    await expect(popup.getByRole('button',{name:'✓ Visited'})).toBeVisible();
    await popup.locator('a.leaflet-popup-close-button').click();
    await expect(popup).not.toBeVisible();
    // Keep UNESCO active. Its new pane must not intercept physical country
    // clicks elsewhere on the map.
    const countryPoint=await page.evaluate(()=>{
      const map=document.querySelector('.leaflet-container').getBoundingClientRect();
      for(let y=Math.max(0,map.top)+30;y<Math.min(innerHeight,map.bottom)-30;y+=24){
        for(let x=Math.max(0,map.left)+30;x<Math.min(innerWidth,map.right)-30;x+=24){
          const el=document.elementFromPoint(x,y)?.closest('[data-country-id][data-visited="false"]');
          if(el)return{x,y,id:el.getAttribute('data-country-id')};
        }
      }
      return null;
    });
    await input(countryPoint);
    await expect(map.locator(`[data-country-id="${countryPoint.id}"][data-visited="true"]`).first()).toBeAttached();
    // Shape quiz Quit respects the established exit contract: desktop
    // closes the overlay back to the map, mobile returns to games home.
    if(isMobile) await page.getByRole('button',{name:/games/i}).click();
    else await page.getByTestId('open-geography-games').click();
    await expect(page.getByTestId('games-panel')).toBeVisible();
    const shape=page.locator('.game-card').filter({has:page.locator('.game-card-title',{hasText:'Shape Quiz'})});
    await shape.getByRole('button',{name:'Play'}).click();
    await page.getByTestId('map-config-start').click();
    await expect(page.getByPlaceholder('Type your answer...')).toBeVisible();
    await page.getByRole('button',{name:'Quit'}).click();
    await expect(page.getByPlaceholder('Type your answer...')).not.toBeVisible();
    if (!isMobile) {
      await expect(map).toBeVisible();
      await page.getByTestId('open-geography-games').click();
    }
    await expect(page.getByTestId('games-panel')).toBeVisible();
  });
}

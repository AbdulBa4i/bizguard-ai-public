const test=require('node:test');
const assert=require('node:assert/strict');
const React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
let server,PrivateHistory,selectHistory,AnalysisOverview,Navbar,RiskGauge;
// Reuse Vite's actual TSX transform; TypeScript7 is a native CLI, not a transpile API.
test.before(async()=>{
 const {createServer}=await import('vite');
 server=await createServer({server:{middlewareMode:true,hmr:false,ws:false},appType:'custom'});
 ({PrivateHistory,selectHistory}=await server.ssrLoadModule('/src/components/PrivateHistory.tsx'));
 ({AnalysisOverview}=await server.ssrLoadModule('/src/components/AnalysisOverview.tsx'));
 ({Navbar}=await server.ssrLoadModule('/src/components/Navbar.tsx'));
 ({RiskGauge}=await server.ssrLoadModule('/src/components/RiskGauge.tsx'));
});
test.after(async()=>{if(server)await server.close();});
const records=[
 {id:'old',name:'Zero revenue company',timestamp:'2026-01-01T12:00:00Z',riskPercent:0,health:100,category:'Non-bankruptcy class',mode:'Real-World Research Mode'},
 {id:'new',name:'HIGH review',timestamp:'2026-02-01T12:00:00Z',riskPercent:89.5,health:10,category:'Bankruptcy class flagged',mode:'Real-World Research Mode'},
];
test('history filters case-insensitively by name/mode/category without mutating records',()=>{
 assert.deepEqual(selectHistory(records,'  ZERO  ','latest').map(r=>r.id),['old']);
 assert.equal(selectHistory(records,'research','latest').length,2);
 assert.equal(selectHistory(records,'unmatched','latest').length,0);
 assert.deepEqual(records.map(r=>r.id),['old','new']);
});
test('history sorts by actual risk or date and preserves zero/100 values',()=>{
 assert.deepEqual(selectHistory(records,'','risk').map(r=>r.id),['new','old']);
 assert.deepEqual(selectHistory(records,'','latest').map(r=>r.id),['new','old']);
 const html=renderToStaticMarkup(React.createElement(PrivateHistory,{records,onReplay:()=>{}}));
 assert.match(html,/0\.0%/);assert.match(html,/100/);assert.match(html,/Find an analysis/);assert.match(html,/aria-label="Replay Zero revenue company"/);
});
test('summary displays backend values and threshold without altering probabilities',()=>{
 for(const [risk,health] of [[0,100],[89.5,10],[100,0]]){
  const html=renderToStaticMarkup(React.createElement(AnalysisOverview,{name:'Record',riskPercent:risk,health,category:'Bankruptcy class flagged',threshold:.14890961649037537,model:'485e60d7be1a',mode:'Experiment B',meaning:'Historical classification'}));
  assert.ok(html.includes(risk.toFixed(1)));assert.match(html,/14\.89/);assert.ok(html.includes(`value="${health}"`));assert.match(html,/Model-derived analytical indicator/);
 }
});
test('history escapes untrusted names and discloses guest non-persistence',()=>{
 const html=renderToStaticMarkup(React.createElement(PrivateHistory,{records:[{...records[0],name:'<script>alert(1)</script>'}],onReplay:()=>{}}));
 assert.ok(!html.includes('<script>'));assert.match(html,/&lt;script&gt;/);
 const empty=renderToStaticMarkup(React.createElement(PrivateHistory,{records:[],onReplay:()=>{},authenticated:false}));
 assert.match(empty,/Guest previews are not saved/);assert.ok(!empty.includes('type="search"'));
});
test('public and guest views share an accessible, collapsed workspace disclosure',()=>{
 const html=renderToStaticMarkup(React.createElement(Navbar,{activePage:'dashboard',setActivePage:()=>{},openMode:()=>{},isAuthenticated:false,guest:true,onLogout:()=>{}}));
 assert.match(html,/aria-controls="workspace-navigation"/);assert.match(html,/aria-expanded="false"/);assert.match(html,/aria-current="page"/);assert.match(html,/Exit demo/);
 const publicHtml=renderToStaticMarkup(React.createElement(Navbar,{activePage:'landing',setActivePage:()=>{},openMode:()=>{},isAuthenticated:false,onLogout:()=>{}}));
 assert.match(publicHtml,/aria-controls="workspace-navigation"/);assert.match(publicHtml,/aria-expanded="false"/);
 assert.match(publicHtml,/id="workspace-navigation"[^>]+hidden/);assert.match(publicHtml,/aria-current="page"[^>]*>Home/);
 assert.doesNotMatch(publicHtml,/Future Insights|Exit demo/);
});
test('workspace URLs preserve mode and internal sign-in destinations without accepting external redirects', async () => {
 const {readRoute,routeURL,authDestination}=await server.ssrLoadModule('/src/navigation.ts');
 const base=new URL('http://localhost/?view=login&next=analytics&mode=research');
 const route=readRoute(base);
 assert.deepEqual(route,{page:'login',mode:'research',next:'analytics'});
 assert.equal(authDestination(route),'Business Analytics');
 assert.equal(routeURL(base,{page:'analytics',mode:'research'}).search,'?view=analytics&mode=research');
 assert.deepEqual(readRoute(new URL('http://localhost/?view=login&next=https://example.org')),{page:'login',mode:'demonstration'});
 assert.deepEqual(readRoute(new URL('http://localhost/?view=unknown&mode=research')),{page:'landing',mode:'research'});
 assert.deepEqual(readRoute(new URL('http://localhost/?view=input&mode=research')),{page:'input',mode:'demonstration'});
 assert.equal(routeURL(new URL('http://localhost/?view=dashboard#activity'),{page:'insights',mode:'demonstration'}).hash,'');
});
test('synthetic gauge labels model scores honestly while preserving numeric output',()=>{
 const html=renderToStaticMarkup(React.createElement(RiskGauge,{probabilityPercent:91.9,riskLevel:'HIGH RISK',healthScore:5}));
 assert.match(html,/91\.9%/);assert.match(html,/Synthetic distress score/);assert.ok(!html.includes('Failure Probability'));assert.match(html,/5/);
});

test('archived report shows unavailable inputs and keeps a retained zero', async () => {
 const {Reports}=await server.ssrLoadModule('/src/pages/Reports.tsx');
 const result={id:'archived-case',timestamp:'2024-01-01',risk_level:'LOW RISK',failure_probability_percent:0,
   classification_threshold:0.5,ratios:[],top_risk_drivers:[],top_mitigating_factors:[],recommendations:[{id:'review',title:'Archived review'}]};
 for(const inputs of [undefined,{inventory:0,working_capital:null}]) {
   const html=renderToStaticMarkup(React.createElement(Reports,{result:{...result,inputs},setActivePage:()=>{}}));
   assert.match(html,/Review conditions were not recorded for this assessment/);
   assert.match(html,/data-input="working_capital">Unavailable for this analysis\./);
   assert.ok(html.includes('data-input="inventory">'+(inputs?'0':'Unavailable for this analysis.')+'</td>'));
 }
});

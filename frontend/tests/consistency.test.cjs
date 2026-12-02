const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const {renderToStaticMarkup} = require('react-dom/server');
let server, SHAPWaterfallChart, SHAPExplanation, Recommendations, Footer, Login;
test.before(async () => {
  const {createServer} = await import('vite');
  server = await createServer({server:{middlewareMode:true,hmr:false,ws:false},appType:'custom'});
  ({SHAPWaterfallChart} = await server.ssrLoadModule('/src/components/SHAPWaterfallChart.tsx'));
  ({SHAPExplanation} = await server.ssrLoadModule('/src/pages/SHAPExplanation.tsx'));
  ({Recommendations} = await server.ssrLoadModule('/src/pages/Recommendations.tsx'));
});
test.after(async () => { if (server) await server.close(); });

test('footer and login render the exact approved project title', async () => {
  ({Footer} = await server.ssrLoadModule('/src/components/Footer.tsx'));
  ({Login} = await server.ssrLoadModule('/src/pages/Login.tsx'));
  const title = 'AI-Based Early Business Failure Prediction and Preventive Decision Support Using XGBoost and Explainable AI for Financial and Operational Data Analysis.';
  for (const component of [Footer, Login]) {
    const html = renderToStaticMarkup(React.createElement(component, {
      setActivePage() {}, onLoginSuccess() {}
    }));
    assert.ok(html.includes(title));
  }
});
const factors = [-0.25, 0, 0.25].map((value, i) => ({feature:`f${i}`,label:`Feature ${i}`,feature_value:1,shap_value:value,impact_magnitude:Math.abs(value),direction:value>0?'increases_risk':'reduces_risk',explanation:'Contribution to the model output.'}));
const result = {company_name:'Example',failure_probability_percent:50,failure_probability:.5,base_value:0,raw_model_output:0,shap_additivity_error:0,shap_factors:factors,recommendations:[],inputs:{}};
test('SHAP renders exact zero as neutral despite the legacy binary direction field', () => {
  const chart = renderToStaticMarkup(React.createElement(SHAPWaterfallChart,{factors}));
  assert.match(chart,/0\.00 \(neutral\)/);
  assert.match(chart,/\+0\.25/);
  assert.match(chart,/-0\.25/);
  const page = renderToStaticMarkup(React.createElement(SHAPExplanation,{result,setActivePage:()=>{}}));
  assert.match(page,/NEUTRAL/);
  assert.match(page,/RAISES MODEL OUTPUT/);
  assert.match(page,/LOWERS MODEL OUTPUT/);
  assert.match(page,/50% synthetic model score/);
  assert.ok(!page.includes('50% failure risk'));
});
test('recommendations disclose management validation and unmeasured effectiveness', () => {
  const page = renderToStaticMarkup(React.createElement(Recommendations,{result,isGuest:false,setActivePage:()=>{}}));
  assert.match(page,/Analytical preventive review recommendations/);
  assert.match(page,/Requires management validation before implementation/);
  assert.match(page,/Effects are not measured or guaranteed/);
});

import { check } from 'k6';
import exec from 'k6/execution';
import http from 'k6/http';
import { Counter, Rate } from 'k6/metrics';

const hits = new Rate('catalog_cache_hit');
const coalesced = new Counter('catalog_cache_coalesced');
const base = __ENV.CATALOG_LOAD_URL;
if (!/^http:\/\/127\.0\.0\.1:\d+\/api\/v1$/.test(base)) throw new Error('Set CATALOG_LOAD_URL to a local test API');

export const options = {
  summaryTrendStats: ['med', 'p(95)', 'p(99)'],
  scenarios: {
    warmup: { executor: 'constant-arrival-rate', rate: 10, duration: '5s', preAllocatedVUs: 60, gracefulStop: '0s' },
    measure: { executor: 'constant-arrival-rate', rate: 10, startTime: '6s', duration: '20s', preAllocatedVUs: 60 },
  },
  thresholds: {
    'http_req_failed{scenario:measure}': ['rate==0'],
    'checks{scenario:measure}': ['rate==1'],
    'dropped_iterations{scenario:measure}': ['count==0'],
    'http_reqs{scenario:measure}': ['count>=199', 'count<=201'],
    'http_req_duration{scenario:measure}': ['p(95)<5000'],
    'http_req_duration{scenario:measure,route:head}': ['p(95)<5000'],
    'http_req_duration{scenario:measure,route:deep}': ['p(95)<5000'],
  },
};

export default function () {
  const deep = exec.scenario.iterationInTest % 10 === 0;
  const path = deep ? '/events?page=2000' : '/events';
  const response = http.get(`${base}${path}`, { tags: { route: deep ? 'deep' : 'head' }, timeout: '5s' });
  check(response, { 'returns 20 public events': (r) => r.status === 200 && r.json('data.items').length === 20 });
  if (exec.scenario.name === 'measure' && !deep) {
    hits.add(response.headers['X-Catalog-Cache'] === 'HIT');
    coalesced.add(Number(response.headers['X-Catalog-Cache'] === 'COALESCED'));
  }
}

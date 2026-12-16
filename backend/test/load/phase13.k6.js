import { check, sleep } from 'k6';
import exec from 'k6/execution';
import http from 'k6/http';
import { Counter, Rate } from 'k6/metrics';

const { BENCH_URL, BENCH_PROFILE, BENCH_SUMMARY, BENCH_WARMUP, BENCH_MEASURE } = __ENV;
if (!/^http:\/\/127\.0\.0\.1:\d+\/api\/v1$/.test(BENCH_URL) || !BENCH_SUMMARY) {
  throw new Error('Start the disposable benchmark with npm run test:load:phase13');
}

const warmup = Number(BENCH_WARMUP);
const measurement = Number(BENCH_MEASURE);
const paceSeconds = 0.5;
const hitRate = new Rate('catalog_list_hit');
const cacheResponses = new Counter('catalog_cache_responses');

function arrival(duration, startTime = 0) {
  return {
    executor: 'constant-arrival-rate', rate: 30, timeUnit: '1s', duration: `${duration}s`,
    startTime: `${startTime}s`, preAllocatedVUs: 60, gracefulStop: '5s',
  };
}

const stages = {
  smoke: [[2, 2], [3, 2]],
  load: [[5, 100], [35, 100], [5, 0]],
  stress: [[5, 100], [12, 100], [10, 250], [10, 500], [12, 500], [5, 0]],
  spike: [[4, 20], [5, 20], [2, 1000], [10, 1000], [2, 20], [10, 20], [3, 0]],
};
const compare = BENCH_PROFILE === 'compare';

export const options = {
  summaryTrendStats: ['med', 'p(95)', 'p(99)', 'max'],
  scenarios: compare ? {
    warmup: arrival(warmup),
    measure: arrival(measurement, warmup + 6),
  } : {
    [BENCH_PROFILE]: {
      executor: 'ramping-vus', startVUs: 0, gracefulRampDown: '5s', gracefulStop: '5s',
      stages: stages[BENCH_PROFILE].map(([seconds, target]) => ({ duration: `${seconds}s`, target })),
    },
  },
  thresholds: compare ? {
    'checks{scenario:measure}': ['rate==1'],
    'http_req_failed{scenario:measure}': ['rate==0'],
    'dropped_iterations{scenario:measure}': ['count==0'],
  } : ['smoke', 'load'].includes(BENCH_PROFILE) ? {
    checks: ['rate==1'],
    http_req_failed: ['rate==0'],
  } : {},
};

// Keep the measured interval separate from warmup, including the per-route latency.
const measured = (metric, route) => `${metric}{scenario:measure${route ? `,route:${route}` : ''}}`;
if (compare) {
  for (const metric of ['http_req_duration', 'http_reqs', 'catalog_list_hit']) {
    options.thresholds[measured(metric)] = [];
  }
  for (const route of ['list', 'detail']) options.thresholds[measured('http_req_duration', route)] = [];
}
for (const state of ['hit', 'miss', 'coalesced', 'bypass']) {
  const key = compare ? `catalog_cache_responses{scenario:measure,state:${state}}` : `catalog_cache_responses{state:${state}}`;
  options.thresholds[key] = [];
}

export default function () {
  const detail = exec.scenario.iterationInTest % 10 === 0;
  const route = detail ? 'detail' : 'list';
  const response = http.get(`${BENCH_URL}/events${detail ? '/catalog-event-2' : ''}`, {
    tags: { route }, timeout: '5s', redirects: 0,
  });
  check(response, {
    'valid public event data': (r) => {
      if (r.status !== 200) return false;
      try {
        return detail ? r.json('data.slug') === 'catalog-event-2' : r.json('data.items')?.length === 20;
      } catch {
        return false;
      }
    },
  });
  if (!detail) {
    const state = response.headers['X-Catalog-Cache']?.toLowerCase() ?? 'missing';
    cacheResponses.add(1, { state });
    hitRate.add(state === 'hit');
  }
  if (!compare) sleep(paceSeconds);
}

export function handleSummary(data) {
  return { [BENCH_SUMMARY]: JSON.stringify(data, null, 2) };
}

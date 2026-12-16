import exec from 'k6/execution';
import http from 'k6/http';
import { Counter } from 'k6/metrics';

const created = new Counter('bookings_created');
const soldOut = new Counter('bookings_sold_out');
const infrastructureErrors = new Counter('booking_infrastructure_errors');
const unexpectedResponses = new Counter('booking_unexpected_responses');

export const options = {
  scenarios: {
    booking: { executor: 'shared-iterations', vus: 20, iterations: 1000, maxDuration: '2m' },
  },
  thresholds: {
    http_reqs: ['count==1000'],
    bookings_created: ['count==100'],
    bookings_sold_out: ['count==900'],
    booking_infrastructure_errors: ['count==0'],
    booking_unexpected_responses: ['count==0'],
    dropped_iterations: ['count==0'],
  },
};

http.setResponseCallback(http.expectedStatuses(201, 409));

const { BOOKING_LOAD_URL, BOOKING_LOAD_TOKENS, BOOKING_LOAD_EVENT, BOOKING_LOAD_TICKET, BOOKING_LOAD_RUN } = __ENV;
if (!/^http:\/\/127\.0\.0\.1:\d+\/api\/v1$/.test(BOOKING_LOAD_URL) || !BOOKING_LOAD_TOKENS
  || !BOOKING_LOAD_EVENT || !BOOKING_LOAD_TICKET || !BOOKING_LOAD_RUN) {
  throw new Error('Launch the local API and fixtures with npm run test:load:bookings');
}
const tokens = JSON.parse(BOOKING_LOAD_TOKENS);
const body = JSON.stringify({
  eventId: BOOKING_LOAD_EVENT, items: [{ ticketTypeId: BOOKING_LOAD_TICKET, quantity: 1 }],
});
let loggedUnexpected = false;

export default function () {
  const iteration = exec.scenario.iterationInTest;
  const response = http.post(`${BOOKING_LOAD_URL}/bookings`, body, {
    headers: {
      Authorization: `Bearer ${tokens[iteration % tokens.length]}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': `${BOOKING_LOAD_RUN}:${iteration}`,
    },
    timeout: '10s',
    redirects: 0,
  });
  const isCreated = response.status === 201;
  const isSoldOut = response.status === 409 && response.headers['Content-Type']?.includes('application/json')
    && response.json('error.code') === 'SOLD_OUT';
  const isInfrastructureError = response.status === 0 || response.status >= 500;
  const isUnexpected = !isCreated && !isSoldOut && !isInfrastructureError;
  created.add(Number(isCreated));
  soldOut.add(Number(isSoldOut));
  infrastructureErrors.add(Number(isInfrastructureError));
  unexpectedResponses.add(Number(isUnexpected));
  if ((isInfrastructureError || isUnexpected) && !loggedUnexpected) {
    console.warn(`Booking request failed with status ${response.status} and k6 error code ${response.error_code}`);
    loggedUnexpected = true;
  }
}

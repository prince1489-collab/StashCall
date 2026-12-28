import { beforeEach, describe, expect, it, vi } from 'vitest';

const { alert, push } = vi.hoisted(() => ({ alert: vi.fn(), push: vi.fn() }));
vi.mock('react-native', () => ({ Alert: { alert } }));
vi.mock('expo-router', () => ({ router: { push, navigate: vi.fn() } }));
vi.mock('../../storage/photos', () => ({ deletePhoto: vi.fn() }));
vi.mock('../../reports/reports', () => ({ noteReading: vi.fn() }));
vi.mock('../../tickets/readTicket', () => ({ readProblem: () => undefined }));
vi.mock('../../ui/Form', () => ({ formatLocalDate: (s: string) => s }));

import type { BusLeg, FlightLeg, Trip } from '../../domain/types';
import type { AppData } from '../../storage/store';
import type { TicketReading } from '../../tickets/readTicket';
import { routeBooking } from '../routeBooking';

const flight: FlightLeg = {
  departure: '2027-02-19T02:15', timeZone: 'Asia/Kolkata', international: true, travelMinutes: 60, bufferMinutes: 180,
  getReadyMinutes: 60, packTime: '20:00', airport: 'BOM', destination: 'LHR', lands: '2027-02-19T07:05',
};
const trip: Trip = { id: 't', name: 'London', itemIds: [], ticked: {}, createdAt: '', flight };
const bus: BusLeg = { departure: '2027-02-19T09:30', arrives: '2027-02-19T12:10', from: 'Heathrow Airport T5', to: 'Solihull' };
const readings = [
  { details: { departure: flight.departure, arrival: flight.lands }, text: '' },
  { details: {}, text: '', buses: [bus] },
] as unknown as TicketReading[];

describe('a bus shared with a flight already in the trip', () => {
  let data: AppData;
  const share = (tickets: { id: string; uri: string; addedAt: string }[]) =>
    routeBooking(
      { data, currentTrip: trip, update: async (fn) => void (data = fn(data)), viewTrip: () => {} },
      readings,
      tickets,
    );
  beforeEach(() => {
    data = { version: 1, owners: [{ id: 'm', name: 'Asha' }], meId: 'm', items: [], trips: [trip] } as unknown as AppData;
    vi.clearAllMocks();
  });

  it.each([
    ['screenshots', [{ id: 'x', uri: 'x.jpg', addedAt: '' }]],
    ['PDFs that keep no pictures', []],
  ])('joins the plan, from %s', async (_, tickets) => {
    expect(await share(tickets)).toBe('saved');
    expect(push).not.toHaveBeenCalled();
    expect(data.trips[0].flight?.bus).toEqual(bus);
    expect(alert.mock.calls[0][1]).toMatch(/Also in your plan: the 09:30 bus from Heathrow Airport T5 to Solihull/);
  });
});

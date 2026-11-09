import { actorInAppMessage } from '../actor-in-app-message';

describe('actorInAppMessage (who did it, in the Expo app)', () => {
  it('adds the name to the end of the message', () => {
    const out = actorInAppMessage({
      events: [{ message: 'Added item Wool rug x1', actorName: 'Amaka Okoye' }],
    });
    expect(out.events[0].message).toBe(
      'Added item Wool rug x1 · by Amaka Okoye',
    );
  });

  it('gives an event with no message a line of its own', () => {
    const out = actorInAppMessage({
      events: [{ message: null, actorName: 'Amaka Okoye' }],
    });
    expect(out.events[0].message).toBe('By Amaka Okoye');
  });

  it('leaves alone what no staff member did', () => {
    const out = actorInAppMessage({
      events: [
        { message: 'Order placed', actorName: null },
        { message: 'Paid', actorName: 'Amaka Okoye' },
      ],
    });
    expect(out.events[0].message).toBe('Order placed');
    expect(out.events[1].message).toBe('Paid · by Amaka Okoye');
  });

  it('returns the order untouched when nobody is named', () => {
    const order = { events: [{ message: 'Order placed', actorName: null }] };
    expect(actorInAppMessage(order)).toBe(order);
  });

  it('copes with an order that has no events', () => {
    const order = {};
    expect(actorInAppMessage(order)).toBe(order);
  });
});

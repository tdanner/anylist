const {expect} = require('chai');
const uuid = require('../../lib/uuid');

describe('uuid', () => {
	it('returns 32 lowercase hex characters', () => {
		expect(uuid()).to.match(/^[\da-f]{32}$/);
	});

	it('returns a different id each call', () => {
		const ids = new Set(Array.from({length: 1000}, () => uuid()));
		expect(ids.size).to.equal(1000);
	});
});

const {expect} = require('chai');
const FormData = require('form-data');
const protobuf = require('../../lib/protobuf');
const definitions = require('../../lib/definitions.json');
const List = require('../../lib/list');
const Item = require('../../lib/item');

const pb = protobuf.build(definitions, 'pcov.proto');

// Capture what the library appends to multipart forms instead of parsing the body.
function captureForms() {
	const appended = [];
	const original = FormData.prototype.append;
	FormData.prototype.append = function (name, value, ...rest) {
		appended.push({name, value});
		return original.call(this, name, value, ...rest);
	};

	return {appended, restore: () => {
		FormData.prototype.append = original;
	}};
}

function fakeClient() {
	const posts = [];
	return {posts, async post(path, options) {
		posts.push({path, options});
		return {body: Buffer.alloc(0)};
	}};
}

describe('protobuf', () => {
	it('builds every message type in definitions.json', () => {
		for (const message of definitions.messages) {
			expect(pb[message.name], message.name).to.be.a('function');
		}
	});

	it('decodes unset fields as null and repeated fields as arrays', () => {
		const decoded = pb.ListItem.decode(new pb.ListItem({identifier: 'abc'}).toBuffer());
		expect(decoded.identifier).to.equal('abc');
		expect(decoded.name).to.equal(null);
		expect(decoded.quantityPb).to.equal(null);
		expect(decoded.prices).to.deep.equal([]);
	});

	it('accepts a single value for a repeated field in setters', () => {
		const list = new pb.PBListOperationList();
		list.setOperations(new pb.PBListOperation({listId: 'l1'}));
		const decoded = pb.PBListOperationList.decode(list.toBuffer());
		expect(decoded.operations).to.have.lengthOf(1);
		expect(decoded.operations[0].listId).to.equal('l1');
	});

	it('decodes a PBUserDataResponse into List and Item instances', () => {
		const response = new pb.PBUserDataResponse({
			shoppingListsResponse: {
				newLists: [{
					identifier: 'list-1',
					name: 'Groceries',
					items: [
						{identifier: 'item-1', listId: 'list-1', name: 'Milk', quantityPb: {amount: '2'}, checked: false},
						{identifier: 'item-2', listId: 'list-1', name: 'Eggs', checked: true},
					],
				}],
			},
		});

		const decoded = pb.PBUserDataResponse.decode(response.toBuffer());
		const [listData] = decoded.shoppingListsResponse.newLists;
		const list = new List(listData, {client: fakeClient(), protobuf: pb, uid: 'user-1'});

		expect(list.name).to.equal('Groceries');
		expect(list.items.map(i => i.name)).to.deep.equal(['Milk', 'Eggs']);
		expect(list.items[0].quantity).to.equal('2');
		expect(list.items[1].checked).to.equal(true);
	});

	it('encodes an added item with its quantity', async () => {
		const client = fakeClient();
		const list = new List({identifier: 'list-1', items: []}, {client, protobuf: pb, uid: 'user-1'});
		const item = new Item({name: 'Apples', quantity: 3}, {client, protobuf: pb, uid: 'user-1'});

		const forms = captureForms();
		try {
			await list.addItem(item);
		} finally {
			forms.restore();
		}

		expect(client.posts).to.have.lengthOf(1);
		expect(client.posts[0].path).to.equal('data/shopping-lists/update');

		const operations = forms.appended.find(a => a.name === 'operations');
		const opList = pb.PBListOperationList.decode(operations.value);
		const [op] = opList.operations;

		expect(op.metadata.handlerId).to.equal('add-shopping-list-item');
		expect(op.metadata.userId).to.equal('user-1');
		expect(op.listId).to.equal('list-1');
		expect(op.listItem.name).to.equal('Apples');
		expect(op.listItem.listId).to.equal('list-1');
		expect(op.listItem.quantityPb.amount).to.equal('3');
	});
});

const {Buffer} = require('buffer');
const protobuf = require('protobufjs');

/**
 * Builds the pcov.proto message classes on protobufjs 7, with the subset of
 * the protobufjs 5 message API this library was written against:
 *
 * - `new Type(props)` and `setFieldName(value)` setters, which accept a
 *   single value for a repeated field
 * - `message.toBuffer()` returns a Buffer
 * - `Type.decode(buffer)` returns a message where every field is an own
 *   property, and unset non-repeated fields are `null` (or the field's
 *   declared default), as protobufjs 5 did.
 *
 * Differences from protobufjs 5: map fields decode to plain objects instead
 * of ProtoBuf.Map, and bytes fields decode to Buffers instead of ByteBuffers.
 * Nothing in this library reads either.
 *
 * @param {object} definitions protobufjs 5 JSON definitions
 * @param {string} packageName package to build, such as 'pcov.proto'
 * @return {Object<string, Function>} message classes by name
 * @private
 */
function build(definitions, packageName) {
	const root = protobuf.Root.fromJSON(toV7Json(definitions));
	const pkg = root.lookup(packageName);
	const classes = {};

	for (const type of pkg.nestedArray) {
		if (type instanceof protobuf.Type) {
			classes[type.name] = messageClass(type);
		}
	}

	return classes;
}

const classByType = new WeakMap();

function messageClass(type) {
	if (classByType.has(type)) {
		return classByType.get(type);
	}

	const Message = class {
		constructor(properties) {
			for (const key of Object.keys(properties || {})) {
				const field = type.fields[key];
				this[key] = field ? asV5Value(field, properties[key]) : properties[key];
			}
		}

		toBuffer() {
			return Buffer.from(type.encode(type.fromObject(this)).finish());
		}

		static decode(buffer) {
			return fromV7(type, type.decode(buffer));
		}
	};

	Object.defineProperty(Message, 'name', {value: type.name});

	for (const field of type.fieldsArray) {
		const setter = 'set' + field.name.charAt(0).toUpperCase() + field.name.slice(1);
		Message.prototype[setter] = function (value) {
			this[field.name] = asV5Value(field, value);
			return this;
		};
	}

	classByType.set(type, Message);
	return Message;
}

// Like protobufjs 5, accept a single value for a repeated field.
function asV5Value(field, value) {
	return field.repeated && value !== null && value !== undefined && !Array.isArray(value) ? [value] : value;
}

// Convert a decoded protobufjs 7 message into protobufjs 5 shape.
function fromV7(type, decoded) {
	const message = new (messageClass(type))();

	for (const field of type.fieldsArray) {
		field.resolve();
		const has = Object.prototype.hasOwnProperty.call(decoded, field.name);
		const value = decoded[field.name];
		const convert = v => field.resolvedType instanceof protobuf.Type ? fromV7(field.resolvedType, v) : v;

		if (field.map) {
			const map = {};
			for (const key of Object.keys(value || {})) {
				map[key] = convert(value[key]);
			}

			message[field.name] = map;
		} else if (field.repeated) {
			message[field.name] = (value || []).map(v => convert(v));
		} else if (has) {
			message[field.name] = convert(value);
		} else if (field.options && Object.prototype.hasOwnProperty.call(field.options, 'default')) {
			message[field.name] = field.typeDefault;
		} else {
			message[field.name] = null;
		}
	}

	return message;
}

// Convert protobufjs 5 JSON ({package, messages, enums}) to protobufjs 7 JSON.
function toV7Json(definitions) {
	let namespace = {nested: messagesAndEnums(definitions)};
	for (const part of definitions.package.split('.').reverse()) {
		namespace = {nested: {[part]: namespace}};
	}

	return namespace;
}

function messagesAndEnums({messages = [], enums = []}) {
	const nested = {};

	for (const enumDef of enums) {
		const values = {};
		for (const {name, id} of enumDef.values) {
			values[name] = id;
		}

		nested[enumDef.name] = {values};
	}

	for (const message of messages) {
		const fields = {};
		for (const field of message.fields) {
			const json = {type: field.type, id: field.id};
			const options = {...field.options};

			if (field.rule === 'map') {
				json.keyType = field.keytype;
			} else {
				json.rule = field.rule;
			}

			if (Object.keys(options).length > 0) {
				json.options = options;
			}

			fields[field.name] = json;
		}

		// The definitions are proto2. protobufjs 7 treats a JSON type with no
		// edition as proto3 (packed repeated fields, implicit presence).
		const json = {edition: 'proto2', fields};
		const inner = messagesAndEnums(message);
		if (Object.keys(inner).length > 0) {
			json.nested = inner;
		}

		nested[message.name] = json;
	}

	return nested;
}

module.exports = {build};

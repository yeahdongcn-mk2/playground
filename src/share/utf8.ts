/**
 * Shared UTF-8 byte helpers for the storage, save and share-link contracts.
 *
 * The implementation lives with the link codec's shared pure-helper chunk so
 * the entry and lazy chunks share one copy; this module keeps the stable import
 * site used by the storage and save contracts.
 */

export {
  decodeUtf8,
  encodeUtf8,
  utf8ByteLength,
  type DecodeUtf8Options,
} from './link-codec';

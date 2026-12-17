module.exports = {
  getRandomValues: function (arr) {
    if (typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function') {
      return globalThis.crypto.getRandomValues(arr);
    }
    for (var i = 0; i < arr.length; i++) {
      arr[i] = Math.floor(Math.random() * 0xffffffff) >>> 0;
    }
    return arr;
  }
};

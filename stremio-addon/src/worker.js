import router from './router.js';

export default {
  async fetch(request) {
    return router.handleRequest(request);
  }
};

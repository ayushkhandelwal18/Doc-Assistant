import { useEffect, useRef, useState } from 'react';
import { apiRequest } from '../lib/api.js';

export function useApiResource(path, refreshKey = 0) {
  const requestKey = `${path}:${refreshKey}`;
  const latestRequestId = useRef(0);
  const [state, setState] = useState({
    path: null,
    key: null,
    data: null,
    loading: true,
    refreshing: false,
    error: '',
  });

  useEffect(() => {
    const requestId = ++latestRequestId.current;
    const controller = new AbortController();

    apiRequest(path, { signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted || latestRequestId.current !== requestId) return;
        setState({
          path,
          key: requestKey,
          data: result,
          loading: false,
          refreshing: false,
          error: '',
        });
      })
      .catch((requestError) => {
        if (controller.signal.aborted || latestRequestId.current !== requestId) return;
        setState((previous) => {
          const keepExisting = previous.path === path && previous.data !== null;
          return {
            path,
            key: requestKey,
            data: keepExisting ? previous.data : null,
            loading: false,
            refreshing: false,
            error: requestError.message,
          };
        });
      });

    return () => {
      controller.abort();
    };
  }, [path, refreshKey, requestKey]);

  const samePathWithData = state.path === path && state.data !== null;
  const isCurrentRequest = state.key === requestKey;

  return {
    data: samePathWithData ? state.data : null,
    loading: !samePathWithData && (!isCurrentRequest || state.loading),
    refreshing: samePathWithData && !isCurrentRequest,
    error: samePathWithData
      ? ''
      : (isCurrentRequest ? state.error : ''),
  };
}

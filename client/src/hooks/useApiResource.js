import { useEffect, useState } from 'react';
import { apiRequest } from '../lib/api.js';

export function useApiResource(path, refreshKey = 0) {
  const requestKey = `${path}:${refreshKey}`;
  const [state, setState] = useState({
    key: null,
    data: null,
    loading: true,
    error: '',
  });

  useEffect(() => {
    let active = true;

    apiRequest(path)
      .then((result) => {
        if (active) {
          setState({
            key: requestKey,
            data: result,
            loading: false,
            error: '',
          });
        }
      })
      .catch((requestError) => {
        if (active) {
          setState({
            key: requestKey,
            data: null,
            loading: false,
            error: requestError.message,
          });
        }
      });

    return () => {
      active = false;
    };
  }, [path, refreshKey, requestKey]);

  const isCurrentRequest = state.key === requestKey;

  return {
    data: isCurrentRequest ? state.data : null,
    loading: !isCurrentRequest || state.loading,
    error: isCurrentRequest ? state.error : '',
  };
}

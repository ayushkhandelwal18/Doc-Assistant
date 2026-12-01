import { HttpError } from '../utils/http-error.js';

export function validate(schema, property = 'body') {
  return (request, _response, next) => {
    const result = schema.safeParse(request[property]);

    if (!result.success) {
      return next(new HttpError(400, `Invalid request ${property}.`));
    }

    request[property] = result.data;
    return next();
  };
}

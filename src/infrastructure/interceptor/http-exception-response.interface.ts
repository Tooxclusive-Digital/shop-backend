interface error {
  message: string;
  code?: string;
}

export interface HttpExceptionResponse {
  error: error;
}

export interface CustomHttpExceptionResponse extends HttpExceptionResponse {
  status: string;
}

(define-library (chibi exceptions)
  (export
   exception-source
   set-port-source-name!)
  (import (scheme base))
  (include-shared "exception"))
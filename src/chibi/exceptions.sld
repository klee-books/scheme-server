(define-library (chibi exceptions)
  (export
   exception-source
   set-port-source-name!)
  (import (chibi))
  (include-shared "exception"))
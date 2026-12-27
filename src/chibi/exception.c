#include <chibi/eval.h>

static sexp klee_exception_source(
    sexp ctx,
    sexp self,
    sexp_sint_t n,
    sexp exn
) {
    return sexp_exception_source(exn);
}

static sexp klee_current_stack_trace(
    sexp ctx,
    sexp self,
    sexp_sint_t n
) {
    return sexp_get_stack_trace(ctx);
}

static sexp klee_set_port_source_name(
    sexp ctx,
    sexp self,
    sexp_sint_t n,
    sexp port,
    sexp name
) {
    sexp_port_name(port) = name;
    sexp_port_sourcep(port) = 1;

    return SEXP_VOID;
}

sexp sexp_init_library(
    sexp ctx,
    sexp self,
    sexp_sint_t n,
    sexp env,
    const char *version,
    const sexp_abi_identifier_t abi
) {
    sexp result;

    result = sexp_define_foreign(
        ctx, env, "exception-source", 1, klee_exception_source
    );

    result = sexp_define_foreign(
        ctx, env, "current-stack-trace", 0, klee_current_stack_trace
    );

    if (sexp_exceptionp(result)) {
        return result;
    }

    if (sexp_exceptionp(result)) {
        return result;
    }

    result = sexp_define_foreign(
        ctx, env, "set-port-source-name!", 2, klee_set_port_source_name
    );

    if (sexp_exceptionp(result)) {
        return result;
    }

    return SEXP_VOID;
}
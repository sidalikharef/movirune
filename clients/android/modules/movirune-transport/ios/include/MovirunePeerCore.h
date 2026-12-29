/* SPDX-License-Identifier: GPL-3.0-or-later */
#ifndef MOVIRUNE_PEER_CORE_H
#define MOVIRUNE_PEER_CORE_H
#ifdef __cplusplus
extern "C" {
#endif
char *movirune_peer_start(const char *cache);
void movirune_peer_stop(void);
void movirune_peer_free(char *value);
#ifdef __cplusplus
}
#endif
#endif
